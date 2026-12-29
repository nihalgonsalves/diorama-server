import { captureLogs } from "@diorama-server/logging/testing";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { z } from "zod";

import {
  createBrowser,
  createTestOAuthClient,
  createUpstream,
  letTimePass,
  oidcSettingsOf,
  requestRefresh,
  signInToApp,
  signInToMcp,
  startServer,
  submitLogin,
  testEnv,
} from "../test/testing.ts";

import { createRefreshTokenSealer } from "./auth/provider-checks.ts";
import { parseConfig } from "./config.ts";
import {
  discoverUpstream,
  type UpstreamIdentityProvider,
  type UpstreamRefresh,
  userFrom,
} from "./oauth/upstream.ts";
import { signInAtProviderPath } from "./shared/shell.ts";

const getDb = useTestDatabase();

const env = { ...testEnv, OIDC_ISSUER: inject("persistentOidcIssuer") };
const config = parseConfig(env);
const appUrl = (path: string) => new URL(path, config.publicUrl);

const bob = "bob@example.com";

type Refresh = UpstreamIdentityProvider["refresh"];

const changeClaims =
  (changes: object) =>
  (refresh: Refresh): Refresh =>
  async (token) => {
    const answer = await refresh(token);
    if (answer.type !== "identified") return answer;
    return { ...answer, user: userFrom({ ...answer.user.claims, ...changes }) };
  };

const meSchema = z.object({ groups: z.array(z.string()) });

const browserOf = async (appFetch: typeof fetch, login: string) => {
  const { browse } = await signInToApp(appFetch, login);
  const me = async () => (await browse(appUrl("/api/me"))).response;
  return {
    status: async () => (await me()).status,
    groups: async () => meSchema.parse(await (await me()).json()).groups,
  };
};

const mcpClientOf = async (signInFetch: typeof fetch, login: string) => {
  const oauthClient = createTestOAuthClient();
  await signInToMcp(signInFetch, oauthClient, login);
  let refreshToken = oauthClient.refreshToken() ?? "";
  return {
    refresh: async (appFetch = signInFetch) => {
      const response = await requestRefresh(appFetch, oauthClient.clientId() ?? "", refreshToken);
      const body = z
        .object({ refresh_token: z.string().optional(), error: z.string().optional() })
        .parse(await response.json());
      refreshToken = body.refresh_token ?? refreshToken;
      return { status: response.status, error: body.error };
    },
  };
};

const ok = { status: 200, error: undefined };
const invalidGrant = { status: 400, error: "invalid_grant" };

beforeEach(async () => {
  await getDb().$client.query("delete from users");
});

describe("when the provider no longer allows a person", () => {
  it("a refused refresh token ends browser and MCP access", async () => {
    const { upstream } = await createUpstream(config);
    const appFetch = await startServer(getDb, config, upstream);
    const browser = await browserOf(appFetch, bob);
    const client = await mcpClientOf(appFetch, bob);

    const { rows } = await getDb().$client.query<{
      issuer: string;
      subject: string;
      sealed_refresh_token: string;
    }>("select issuer, subject, sealed_refresh_token from accounts");
    const [account] = rows;
    if (!account) throw new Error("There is no account");
    const opened = await createRefreshTokenSealer(config.serverSecrets).open(
      account,
      account.sealed_refresh_token,
    );
    if (opened.type !== "opened") throw new Error("The stored token is unreadable");
    await upstream.refresh(opened.payload.refreshToken);

    await expect(browser.status()).resolves.toBe(200);
    await letTimePass(getDb(), { hours: 2 });
    await expect(browser.status()).resolves.toBe(401);
    await expect(client.refresh()).resolves.toStrictEqual(invalidGrant);
  });

  it("an answer that fails the admission rule ends browser and MCP access", async () => {
    const { ORG_TRUST_ALL_USERS: _, ...withoutRule } = env;
    const login = "dave@contractor.example";
    const signInFetch = await startServer(getDb, config);
    const browser = await browserOf(signInFetch, login);
    const client = await mcpClientOf(signInFetch, login);
    await letTimePass(getDb(), { hours: 2 });

    const stricter = await startServer(getDb, parseConfig({ ...withoutRule, ORG_GROUP: "staff" }));

    await expect(client.refresh(stricter)).resolves.toStrictEqual(invalidGrant);
    await expect(browser.status()).resolves.toBe(401);
  });
});

it("an account from a replaced provider loses access at once, and its refresh token isn't sent", async () => {
  const signInFetch = await startServer(getDb, config);
  const browser = await browserOf(signInFetch, bob);
  const client = await mcpClientOf(signInFetch, bob);

  const replaced = parseConfig(testEnv);
  const { upstream, refresh } = await createUpstream(replaced);
  const appFetch = await startServer(getDb, replaced, upstream);

  await expect(client.refresh(appFetch)).resolves.toStrictEqual(invalidGrant);
  await expect(browser.status()).resolves.toBe(401);
  expect(refresh).not.toHaveBeenCalled();
});

const storedMembers = async () => {
  const { rows } = await getDb().$client.query<Record<string, unknown>>(
    "select name, email, email_verified, role from users join memberships on user_id = users.id",
  );
  return rows;
};

it("a provider can't sign in an account of another issuer", async () => {
  const { upstream } = await createUpstream(config);
  const appFetch = await startServer(getDb, config, { ...upstream, isIssuerOf: () => false });

  const { response } = await submitLogin(createBrowser(appFetch), appUrl("/auth/sign-in"), bob);

  expect(response.status).toBe(502);
  await expect(storedMembers()).resolves.toStrictEqual([]);
});

describe("the end of an MCP grant", () => {
  it("moves with each confirmation, for the client that refreshes and no other", async () => {
    const appFetch = await startServer(getDb, config);
    const used = await mcpClientOf(appFetch, bob);
    const unused = await mcpClientOf(appFetch, bob);

    await letTimePass(getDb(), { days: 20 });
    await expect(used.refresh()).resolves.toStrictEqual(ok);
    await letTimePass(getDb(), { days: 20 });

    await expect(used.refresh()).resolves.toStrictEqual(ok);
    await expect(unused.refresh()).resolves.toStrictEqual(invalidGrant);
  });

  it("never passes the configured maximum after the sign-in", async () => {
    const appFetch = await startServer(getDb, parseConfig({ ...env, MCP_GRANT_MAX_DAYS: "40" }));
    const client = await mcpClientOf(appFetch, bob);

    await letTimePass(getDb(), { days: 20 });
    await expect(client.refresh()).resolves.toStrictEqual(ok);
    await letTimePass(getDb(), { days: 19 });
    await expect(client.refresh()).resolves.toStrictEqual(ok);
    await letTimePass(getDb(), { days: 1 });
    await expect(client.refresh()).resolves.toStrictEqual(invalidGrant);
  });
});

it("an outage suspends access after 24 hours, and access returns with the provider", async () => {
  let isDown = true;
  const { upstream } = await createUpstream(
    config,
    (refresh) => async (token) => (isDown ? { type: "failed" } : refresh(token)),
  );
  const appFetch = await startServer(getDb, config, upstream);
  const browser = await browserOf(appFetch, bob);
  const client = await mcpClientOf(appFetch, bob);

  await letTimePass(getDb(), { hours: 23 });
  await expect(browser.status()).resolves.toBe(200);
  await expect(client.refresh()).resolves.toStrictEqual(ok);

  await letTimePass(getDb(), { hours: 2 });
  await expect(browser.status()).resolves.toBe(401);
  await expect(client.refresh()).resolves.toStrictEqual({
    status: 503,
    error: "temporarily_unavailable",
  });

  isDown = false;
  await letTimePass(getDb(), { minutes: 2 });
  await expect(client.refresh()).resolves.toStrictEqual(ok);
  await expect(browser.status()).resolves.toBe(200);
});

describe("when a refreshed ID token leaves claims out", () => {
  const { ORG_TRUST_ALL_USERS: _, ...withoutRule } = env;
  const login = "alice@example.com";

  it.each([
    [{ ORG_GROUP: "staff" }, "groups"],
    [{ ORG_EMAIL_DOMAINS: "example.com" }, "email"],
    [{ ORG_EMAIL_DOMAINS: "example.com" }, "email_verified"],
  ])("with %o, access ends without %s, and the log names the claim", async (rule, claim) => {
    const logs = captureLogs();
    const { upstream } = await createUpstream(config, changeClaims({ [claim]: undefined }));
    const appFetch = await startServer(getDb, parseConfig({ ...withoutRule, ...rule }), upstream);
    const browser = await browserOf(appFetch, login);
    const client = await mcpClientOf(appFetch, login);
    await letTimePass(getDb(), { hours: 2 });

    await expect(browser.status()).resolves.toBe(401);
    await expect(client.refresh()).resolves.toStrictEqual(invalidGrant);
    expect(logs.join("")).toContain(`"during":"refresh"`);
    expect(logs.join("")).toContain(`"missingClaims":["${claim}"]`);
  });

  it("the groups and the admin role go, if admission doesn't need them", async () => {
    const { upstream } = await createUpstream(config, changeClaims({ groups: undefined }));
    const browser = await browserOf(await startServer(getDb, config, upstream), login);
    await expect(storedMembers()).resolves.toMatchObject([{ role: "admin" }]);
    await letTimePass(getDb(), { hours: 2 });

    await expect(browser.groups()).resolves.toStrictEqual([]);
    await expect(storedMembers()).resolves.toMatchObject([{ role: "member" }]);
  });

  it("an omitted name or address stays, but an address without email_verified is unverified", async () => {
    const changes: Record<string, unknown> = { name: undefined, email: undefined };
    const { upstream } = await createUpstream(config, changeClaims(changes));
    const browser = await browserOf(await startServer(getDb, config, upstream), login);
    await letTimePass(getDb(), { hours: 2 });
    await expect(browser.status()).resolves.toBe(200);
    const unchanged = { name: "Alice", email: login };
    await expect(storedMembers()).resolves.toMatchObject([{ ...unchanged, email_verified: true }]);

    Object.assign(changes, { email: login, email_verified: undefined });
    await letTimePass(getDb(), { hours: 2 });
    await expect(browser.status()).resolves.toBe(200);
    await expect(storedMembers()).resolves.toMatchObject([{ ...unchanged, email_verified: false }]);
  });

  it("an answer without an ID token changes and extends nothing, even in an outage", async () => {
    const { upstream, refresh } = await createUpstream(config, (dexRefresh) => async (token) => {
      const answer = await dexRefresh(token);
      return answer.type === "identified"
        ? { type: "not-identified", nextRefreshToken: answer.nextRefreshToken }
        : answer;
    });
    const appFetch = await startServer(getDb, config, upstream);
    const browser = await browserOf(appFetch, login);
    const client = await mcpClientOf(appFetch, login);
    await letTimePass(getDb(), { days: 2 });

    await expect(browser.groups()).resolves.toStrictEqual(["admins", "engineering", "staff"]);
    await expect(storedMembers()).resolves.toMatchObject([{ name: "Alice", role: "admin" }]);

    refresh.mockResolvedValue({ type: "failed" });
    await letTimePass(getDb(), { days: 2 });
    await expect(browser.status()).resolves.toBe(200);
    await expect(client.refresh()).resolves.toStrictEqual(ok);
    await letTimePass(getDb(), { days: 26 });
    await expect(client.refresh()).resolves.toStrictEqual(invalidGrant);
  });
});

it("an answer about another account isn't applied", async () => {
  const { upstream } = await createUpstream(
    config,
    changeClaims({ sub: "another", groups: ["another"] }),
  );
  const browser = await browserOf(await startServer(getDb, config, upstream), bob);
  await letTimePass(getDb(), { hours: 2 });

  await expect(browser.groups()).resolves.toStrictEqual(["engineering", "staff"]);
  await letTimePass(getDb(), { hours: 24 });
  await expect(browser.status()).resolves.toBe(401);
});

it("a refresh token refused after a newer sign-in doesn't end the new session", async () => {
  const answered = Promise.withResolvers<UpstreamRefresh>();
  const { upstream, refresh } = await createUpstream(config, () => async () => answered.promise);
  const appFetch = await startServer(getDb, config, upstream);
  const before = await browserOf(appFetch, bob);
  await letTimePass(getDb(), { hours: 2 });

  const duringCheck = before.status();
  await vi.waitFor(() => {
    expect(refresh).toHaveBeenCalledOnce();
  });
  const after = await browserOf(appFetch, bob);
  answered.resolve({ type: "refresh-token-refused" });

  await duringCheck;
  await expect(after.status()).resolves.toBe(200);
});

it("requests to several servers at once ask the provider once", async () => {
  const { upstream, refresh } = await createUpstream(config, (dexRefresh) => async (token) => {
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    return dexRefresh(token);
  });
  const servers = [
    await startServer(getDb, config, upstream),
    await startServer(getDb, config, upstream),
  ];
  const signedInOneAtATime = [];
  for (const appFetch of servers) {
    signedInOneAtATime.push({
      browser: await browserOf(appFetch, bob),
      client: await mcpClientOf(appFetch, bob),
    });
  }
  await letTimePass(getDb(), { hours: 2 });

  const statuses = await Promise.all(
    signedInOneAtATime.flatMap(({ browser, client }) => [
      browser.status(),
      browser.status(),
      client.refresh().then(({ status }) => status),
    ]),
  );

  expect(statuses).toStrictEqual(statuses.map(() => 200));
  expect(refresh).toHaveBeenCalledOnce();
});

it("another server takes over a check whose server stopped", async () => {
  const stopped = await createUpstream(config, () => async () => new Promise(() => undefined));
  const running = await createUpstream(config);
  let currentFetch = await startServer(getDb, config, stopped.upstream);
  const browser = await browserOf(async (input, init) => currentFetch(input, init), bob);
  await letTimePass(getDb(), { hours: 2 });

  void browser.status();
  await expect.poll(() => stopped.refresh.mock.calls.length).toBe(1);

  currentFetch = await startServer(getDb, config, running.upstream);
  await expect(browser.status()).resolves.toBe(200);
  expect(running.refresh).not.toHaveBeenCalled();

  await letTimePass(getDb(), { minutes: 1 });
  await expect(browser.status()).resolves.toBe(200);
  expect(running.refresh).toHaveBeenCalledOnce();
});

const startWithSecret = async (serverSecret: string) => {
  const { upstream, refresh } = await createUpstream(config);
  const newConfig = parseConfig({ ...env, SERVER_SECRET: serverSecret });
  return { appFetch: await startServer(getDb, newConfig, upstream), refresh };
};

describe("after a new server secret", () => {
  it("checks go on if the old one is kept", async () => {
    let currentFetch = await startServer(getDb, config);
    const browser = await browserOf(async (input, init) => currentFetch(input, init), bob);

    const { appFetch, refresh } = await startWithSecret(
      `a-newer-${env.SERVER_SECRET},${env.SERVER_SECRET}`,
    );
    currentFetch = appFetch;
    await letTimePass(getDb(), { days: 2 });

    await expect(browser.status()).resolves.toBe(200);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("access lasts 24 hours without the old one, until the person signs in again", async () => {
    const logs = captureLogs();
    let currentFetch = await startServer(getDb, config);
    const browser = await browserOf(async (input, init) => currentFetch(input, init), bob);

    const { appFetch, refresh } = await startWithSecret(`a-newer-${env.SERVER_SECRET}`);
    currentFetch = appFetch;
    await letTimePass(getDb(), { hours: 23 });
    await expect(browser.status()).resolves.toBe(200);
    await letTimePass(getDb(), { hours: 2 });
    await expect(browser.status()).resolves.toBe(401);
    expect(refresh).not.toHaveBeenCalled();
    expect(logs.join("")).toContain("No SERVER_SECRET opens an account's refresh token");

    const signedInAgain = await browserOf(appFetch, bob);
    await expect(signedInAgain.status()).resolves.toBe(200);
  });
});

describe("a provider that refuses offline access still signs people in", () => {
  it("when it refuses in the redirect", async () => {
    const appFetch = await startServer(getDb, config);
    const browse = createBrowser(
      appFetch,
      (url) => url.origin === oidcSettingsOf(config).issuer.origin,
    );
    const { url: first } = await browse(appUrl(signInAtProviderPath("/", "oidc")));
    expect(first.searchParams.get("scope")).toContain("offline_access");

    const callback = new URLSearchParams({
      state: first.searchParams.get("state") ?? "",
      error: "invalid_scope",
    });
    const { url: second } = await browse(appUrl(`/auth/callback?${callback.toString()}`));

    expect(second.origin).toBe(oidcSettingsOf(config).issuer.origin);
    expect(second.searchParams.get("scope")).not.toContain("offline_access");
  });

  it("when it refuses in exchange for the code", async () => {
    const dex = await discoverUpstream(config.publicUrl, oidcSettingsOf(config));
    const appFetch = await startServer(getDb, config, {
      ...dex,
      finishLogin: async (callbackUrl, checks) =>
        checks.offlineAccess === "requested"
          ? { type: "offline-access-refused" }
          : dex.finishLogin(callbackUrl, checks),
    });
    const browse = createBrowser(appFetch);

    const { url: retry } = await submitLogin(
      browse,
      appUrl("/auth/sign-in?return_to=/api/me"),
      bob,
    );
    const { response } = await submitLogin(browse, retry, bob);

    await expect(response.json()).resolves.toMatchObject({ email: bob });
  });
});
