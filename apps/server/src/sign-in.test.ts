import { authorizeOrg } from "@diorama-server/core/auth/authorization";
import { createPostgresSessionStore } from "@diorama-server/storage-postgres/session-store";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { extractWWWAuthenticateParams } from "@modelcontextprotocol/client";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  beginMcpSignIn,
  callClientInfo,
  clientRedirectUrl,
  config,
  connect,
  consentIn,
  createBrowser,
  createClientBrowser,
  createTestOAuthClient,
  directivesOf,
  endlessBody,
  letTimePass,
  oidcSettingsOf,
  metadataDocumentClientId,
  otherSiteRedirectUrl,
  postMcp,
  requestRefresh,
  signInToApp,
  signInToMcp,
  renderedPageSchema,
  requestAuthorization,
  startServer,
  submitLogin,
  testEnv,
} from "../test/testing.ts";

import { parseConfig } from "./config.ts";
import { signInAtProviderPath, signInPagePath, signInPath } from "./shared/shell.ts";

const getDb = useTestDatabase();

const query = async (text: string) => getDb().$client.query(text);

const letTimePassWithoutProviderChecks = async (time: Temporal.DurationLike) => {
  await query("update accounts set sealed_refresh_token = null");
  await letTimePass(getDb(), time);
};

const recognisedClientId = "https://claude.ai/oauth/mcp-oauth-client-metadata";

const requestTools = async (serverFetch: typeof fetch, accessToken?: string) =>
  postMcp(serverFetch, { jsonrpc: "2.0", id: 1, method: "tools/list" }, accessToken);

describe("signing in to the MCP server", () => {
  let appFetch: typeof fetch;

  beforeAll(async () => {
    appFetch = await startServer(getDb);
  });

  const listTools = async (accessToken?: string) => requestTools(appFetch, accessToken);

  it("an unauthenticated request points the client to the authorization server", async () => {
    const response = await listTools();

    expect(response.status).toBe(401);
    const { resourceMetadataUrl } = extractWWWAuthenticateParams(response);
    expect(resourceMetadataUrl?.href).toBe(
      "https://localhost:4000/.well-known/oauth-protected-resource/mcp",
    );

    const metadata = z
      .object({ resource: z.string(), authorization_servers: z.array(z.string()) })
      .parse(await (await appFetch(resourceMetadataUrl ?? "")).json());
    expect(metadata).toStrictEqual({
      resource: "https://localhost:4000/mcp",
      authorization_servers: ["https://localhost:4000"],
    });
  });

  it.each(["register", "token", "revoke", "consent"])(
    "/oauth/%s refuses an oversized body, whether or not it declares its size",
    async (endpoint) => {
      const post = async (init: RequestInit, headers = {}) =>
        appFetch(new URL(`/oauth/${endpoint}`, config.publicUrl), {
          method: "POST",
          headers: { "sec-fetch-site": "same-origin", ...headers },
          ...init,
        });
      const body = "x".repeat(1024 * 1024);
      for (const response of [
        await post({ body }, { "content-length": String(body.length) }),
        await post(endlessBody()),
      ]) {
        expect(response.status).toBe(413);
        await expect(response.json()).resolves.toMatchObject({ error: "invalid_request" });
      }
    },
  );

  it("/mcp refuses an oversized body that doesn't declare its size", async () => {
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, "alice@example.com");
    const response = await appFetch(config.mcpUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${oauthClient.accessToken()}` },
      ...endlessBody(),
    });
    expect(response.status).toBe(413);
  });

  const signIn = async (oauthClient: ReturnType<typeof createTestOAuthClient>) => {
    const consentPage = await signInToMcp(appFetch, oauthClient, "alice@example.com");
    return { info: await callClientInfo(oauthClient, appFetch), consentPage };
  };

  it("a user signs in through the identity provider and calls tools as themselves", async () => {
    const { info, consentPage } = await signIn(createTestOAuthClient());

    expect(directivesOf(consentPage.policy).get("form-action")).toStrictEqual(["'self'"]);
    expect(info.principal).toStrictEqual({
      email: "alice@example.com",
      groups: ["admins", "engineering", "staff"],
    });
  });

  it("every tool tells the client that it needs OAuth", async () => {
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, "alice@example.com");
    const client = await connect(oauthClient, appFetch);
    const { tools } = await client.listTools();
    await client.close();

    expect(tools).not.toHaveLength(0);
    for (const { name, _meta } of tools) {
      expect(_meta, name).toMatchObject({ securitySchemes: [{ type: "oauth2", scopes: [] }] });
    }
  });

  it("a client identified by a metadata document signs in without registering", async () => {
    const { info, consentPage } = await signIn(createTestOAuthClient(metadataDocumentClientId));

    expect(info.token.clientId).toBe(metadataDocumentClientId);
    expect(consentPage.consent).toMatchObject({
      client: { type: "verified-host", name: "client.example" },
    });
  });

  it.each([
    {
      clientId: recognisedClientId,
      redirectUri: "https://claude.ai/callback",
      recognisedAs: "claude",
    },
    {
      clientId: recognisedClientId,
      redirectUri: otherSiteRedirectUrl,
      recognisedAs: "unrecognised",
    },
    { clientId: recognisedClientId, redirectUri: clientRedirectUrl, recognisedAs: "unrecognised" },
    {
      clientId: "https://claude.ai/other-client",
      redirectUri: "https://claude.ai/callback",
      recognisedAs: "unrecognised",
    },
  ])(
    "consent for $clientId returning to $redirectUri is $recognisedAs",
    async ({ clientId, redirectUri, recognisedAs }) => {
      const signInUrl = await requestAuthorization(appFetch, createTestOAuthClient(clientId));
      signInUrl.searchParams.set("redirect_uri", redirectUri);

      const landing = await submitLogin(
        createClientBrowser(appFetch),
        signInUrl,
        "alice@example.com",
      );

      await expect(consentIn(landing.response)).resolves.toMatchObject({ recognisedAs });
    },
  );

  it("a sign-in survives a server restart", async () => {
    const oauthClient = createTestOAuthClient();
    await signIn(oauthClient);

    const info = await callClientInfo(oauthClient, await startServer(getDb));

    expect(info.principal.email).toBe("alice@example.com");
  });

  const tokensSchema = z.object({
    access_token: z.string(),
    refresh_token: z.string(),
    expires_in: z.number(),
  });

  const refresh = async (clientId: string, refreshToken: string) =>
    requestRefresh(appFetch, clientId, refreshToken);

  const refreshed = async (clientId: string, refreshToken: string) => {
    const response = await refresh(clientId, refreshToken);
    expect(response.status).toBe(200);
    return tokensSchema.parse(await response.json());
  };

  const accessTokenWorks = async (accessToken: string) =>
    (await listTools(accessToken)).status !== 401;

  const signInForRefresh = async (beforeConsenting?: () => Promise<void>) => {
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, "alice@example.com", beforeConsenting);
    return {
      clientId: oauthClient.clientId() ?? "",
      accessToken: oauthClient.accessToken() ?? "",
      refreshToken: oauthClient.refreshToken() ?? "",
    };
  };

  const expectRevoked = async (clientId: string, tokens: z.infer<typeof tokensSchema>) => {
    expect((await refresh(clientId, tokens.refresh_token)).status).toBe(400);
    await expect(accessTokenWorks(tokens.access_token)).resolves.toBe(false);
  };

  it("two refreshes at once, or a retry, with one refresh token get the same tokens and keep the previous access token working", async () => {
    const { clientId, accessToken, refreshToken } = await signInForRefresh();

    const [first, second] = await Promise.all([
      refreshed(clientId, refreshToken),
      refreshed(clientId, refreshToken),
    ]);

    expect(second).toStrictEqual(first);
    await expect(refreshed(clientId, refreshToken)).resolves.toStrictEqual(first);
    await expect(accessTokenWorks(accessToken)).resolves.toBe(true);
    await expect(accessTokenWorks(first.access_token)).resolves.toBe(true);
  });

  it("a refresh token used again after the replay window revokes the grant", async () => {
    const { clientId, refreshToken } = await signInForRefresh();
    const tokens = await refreshed(clientId, refreshToken);
    await letTimePassWithoutProviderChecks({ seconds: 61 });

    expect((await refresh(clientId, refreshToken)).status).toBe(400);
    await expectRevoked(clientId, tokens);
  });

  const refreshedTimes = async (clientId: string, refreshToken: string, times: number) => {
    let tokens = await refreshed(clientId, refreshToken);
    for (let count = 1; count < times; count += 1) {
      tokens = await refreshed(clientId, tokens.refresh_token);
    }
    return tokens;
  };

  it.each([2, 5])(
    "a refresh token used again after %i refreshes revokes the grant",
    async (times) => {
      const { clientId, refreshToken } = await signInForRefresh();
      const latest = await refreshedTimes(clientId, refreshToken, times);

      expect((await refresh(clientId, refreshToken)).status).toBe(400);
      await expectRevoked(clientId, latest);
    },
  );

  it("another client can't use a grant's refresh tokens, or revoke it with them", async () => {
    const { clientId, refreshToken } = await signInForRefresh();
    const latest = await refreshedTimes(clientId, refreshToken, 2);

    for (const token of [latest.refresh_token, refreshToken]) {
      expect((await refresh(metadataDocumentClientId, token)).status).toBe(400);
    }

    await refreshed(clientId, latest.refresh_token);
  });

  const expectInvalidGrant = async (clientId: string, refreshToken: string) => {
    const response = await refresh(clientId, refreshToken);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_grant" });
  };

  it("without provider checks, a grant ends 30 days after the sign-in, however often it is refreshed", async () => {
    const { clientId, refreshToken } = await signInForRefresh();
    await letTimePassWithoutProviderChecks({ days: 15 });
    const halfway = await refreshed(clientId, refreshToken);
    expect(halfway.expires_in).toBeGreaterThan(59 * 60);

    await letTimePassWithoutProviderChecks({ days: 14, hours: 23, minutes: 50 });
    const last = await refreshed(clientId, halfway.refresh_token);
    expect(last.expires_in).toBeGreaterThan(9 * 60);
    expect(last.expires_in).toBeLessThanOrEqual(10 * 60);
    await expect(accessTokenWorks(last.access_token)).resolves.toBe(true);

    await letTimePassWithoutProviderChecks({ minutes: 10 });
    await expect(accessTokenWorks(last.access_token)).resolves.toBe(false);
    await expectInvalidGrant(clientId, last.refresh_token);
    await expectInvalidGrant(clientId, halfway.refresh_token);
  });

  it("a slow consent doesn't move the end of the grant", async () => {
    const { clientId, refreshToken } = await signInForRefresh(async () =>
      letTimePassWithoutProviderChecks({ minutes: 9 }),
    );
    await letTimePassWithoutProviderChecks({ days: 29, hours: 23, minutes: 50 });
    const last = await refreshed(clientId, refreshToken);
    expect(last.expires_in).toBeLessThanOrEqual(60);

    await letTimePassWithoutProviderChecks({ minutes: 1 });
    await expectInvalidGrant(clientId, last.refresh_token);
  });
});

const appUrl = (path: string) => new URL(path, config.publicUrl);

const callbackUrl = (params: Record<string, string>) =>
  appUrl(`/auth/callback?${new URLSearchParams(params).toString()}`);

describe("signing in to the browser UI", () => {
  let appFetch: typeof fetch;

  beforeAll(async () => {
    appFetch = await startServer(getDb);
  });

  const signIn = async (returnTo: string) => {
    const browse = createBrowser(appFetch);
    const signInUrl = appUrl(
      `/auth/sign-in?${new URLSearchParams({ return_to: returnTo }).toString()}`,
    );
    const landing = await submitLogin(browse, signInUrl, "bob@example.com");
    const me = async () => (await browse(appUrl("/api/me"))).response.status;
    return { browse, landing, me };
  };

  it("a user signs in through the identity provider and returns to where they started", async () => {
    const { landing, me } = await signIn("/api/me?from=test#share");

    expect(landing.url.href).toBe(appUrl("/api/me?from=test#share").href);
    await expect(landing.response.json()).resolves.toMatchObject({
      email: "bob@example.com",
      groups: ["engineering", "staff"],
    });
    await expect(me()).resolves.toBe(200);
  });

  it.each(["//evil.example/", "/\\evil.example/", "https://evil.example/"])(
    "a return_to of %s is replaced with the home page",
    async (returnTo) => {
      const { landing } = await signIn(returnTo);
      expect(landing.url.href).toBe(appUrl("/org/test-org").href);
    },
  );

  it("a return_to whose path names another host stays on the app", async () => {
    const { landing } = await signIn("/.//evil.example/");
    expect(landing.url.href).toBe(appUrl("/evil.example/").href);
  });

  const startSignIn = async (
    browse = createBrowser(appFetch, (url) =>
      url.href.startsWith(oidcSettingsOf(config).issuer.href),
    ),
  ) => {
    const { url } = await browse(appUrl(signInAtProviderPath("/", "oidc")));
    return { browse, state: url.searchParams.get("state") ?? "" };
  };

  it.each([
    ["access_denied", 400],
    [undefined, 502],
  ])("a callback with upstream error %s fails with %i", async (error, status) => {
    const { browse, state } = await startSignIn();
    const callback = callbackUrl(error === undefined ? { state } : { state, error });
    expect((await browse(callback)).response.status).toBe(status);
  });

  it("the sign-in page sends people who are signed in to where they were going", async () => {
    const { browse } = await signIn("/api/me");
    const { url } = await browse(appUrl(signInPath("/api/me?from=test#share")));
    expect(url.href).toBe(appUrl("/api/me?from=test#share").href);
  });

  it("the sign-in page still lets people who are signed in change accounts", async () => {
    const { browse } = await signIn("/api/me");
    const { url, response } = await browse(appUrl(signInPath("/api/me", "ask-which")));
    expect(url.pathname).toBe(signInPagePath);
    expect(renderedPageSchema.parse(await response.json()).signIn?.choices).toHaveLength(1);
  });

  it("signing in again ends the previous session", async () => {
    await query("delete from browser_sessions");
    const { browse } = await signIn("/api/me");

    await submitLogin(browse, appUrl(signInPath("/", "ask-which")), "bob@example.com");

    const { rows } = await query("select 1 from browser_sessions");
    expect(rows).toHaveLength(1);
  });

  it("signing out ends the session, but only from the same origin", async () => {
    const { browse, me } = await signIn("/api/me");
    const logout = async (headers: Record<string, string>) =>
      (await browse(appUrl("/auth/logout"), { method: "POST", headers })).response.status;

    await expect(logout({})).resolves.toBe(403);
    await expect(logout({ "sec-fetch-site": "cross-site" })).resolves.toBe(403);
    await expect(logout({ "sec-fetch-site": "same-site" })).resolves.toBe(403);
    await expect(me()).resolves.toBe(200);

    await expect(logout({ "sec-fetch-site": "same-origin" })).resolves.toBe(200);
    await expect(me()).resolves.toBe(401);
  });

  it("signing out leads to the sign-in page, which says so", async () => {
    const { browse } = await signIn("/api/me");

    const { url, response } = await browse(appUrl("/auth/logout"), {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });

    expect(url.pathname).toBe("/auth/sign-in");
    expect(renderedPageSchema.parse(await response.json()).signIn?.reason).toMatchObject({
      type: "just-signed-out",
    });
  });

  it.each([
    [{}, "Test Org"],
    [{ OIDC_PROVIDER_NAME: "Okta" }, "Okta"],
  ])("with %o, the provider is called %s", async (env, name) => {
    const browse = createBrowser(await startServer(getDb, parseConfig({ ...testEnv, ...env })));
    const { response } = await browse(appUrl("/auth/sign-in"));
    const { signIn: page } = renderedPageSchema.parse(await response.json());
    expect(page?.choices.map((choice) => choice.name)).toStrictEqual([name]);
  });

  it("other cookie-authenticated forms refuse cross-origin posts", async () => {
    const response = await appFetch(appUrl("/oauth/consent"), {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site" },
      body: new URLSearchParams({ consent_id: "any", decision: "approve" }),
    });
    expect(response.status).toBe(403);
  });

  it("a session ends 30 days after the sign-in, however often it is used", async () => {
    const { me } = await signIn("/api/me");
    await letTimePassWithoutProviderChecks({ days: 29 });
    await expect(me()).resolves.toBe(200);
    await letTimePassWithoutProviderChecks({ days: 1 });
    await expect(me()).resolves.toBe(401);
  });

  it("a browser session doesn't authenticate MCP requests", async () => {
    const { browse } = await signIn("/api/me");

    const { response } = await browse(config.mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(response.status).toBe(401);
  });
});

const signInBothWays = async (login: string) => {
  const appFetch = await startServer(getDb);
  const { browse } = await signInToApp(appFetch, login);
  const oauthClient = createTestOAuthClient();
  await signInToMcp(appFetch, oauthClient, login);
  const clientId = oauthClient.clientId() ?? "";
  return async () => ({
    session: (await browse(appUrl("/api/me"))).response.status,
    accessToken: (await requestTools(appFetch, oauthClient.accessToken())).status,
    refreshToken: (await requestRefresh(appFetch, clientId, oauthClient.refreshToken() ?? ""))
      .status,
  });
};

describe("admission", () => {
  const { ORG_TRUST_ALL_USERS: _, ...withoutRule } = testEnv;

  const signIn = async (rule: Record<string, string>, login: string) => {
    const browse = createBrowser(
      await startServer(getDb, parseConfig({ ...withoutRule, ...rule })),
    );
    const { response } = await submitLogin(
      browse,
      appUrl("/auth/sign-in?return_to=/api/me"),
      login,
    );
    return { browse, status: response.status };
  };

  it.each([
    [{ ORG_GROUP: "staff" }, "bob@example.com", 200],
    [{ ORG_GROUP: "staff" }, "dave@contractor.example", 403],
    [{ ORG_EMAIL_DOMAINS: "other.example, Example.com" }, "bob@example.com", 200],
    [{ ORG_EMAIL_DOMAINS: "example.com" }, "dave@contractor.example", 403],
    [{ ORG_TRUST_ALL_USERS: "true" }, "dave@contractor.example", 200],
  ])("with %o, %s gets status %i", async (rule, login, status) => {
    await expect(signIn(rule, login)).resolves.toMatchObject({ status });
  });

  it("a refused account gets no user and no session", async () => {
    await query("delete from users");
    const { browse } = await signIn({ ORG_GROUP: "staff" }, "dave@contractor.example");

    expect((await browse(appUrl("/api/me"))).response.status).toBe(401);
    expect((await query("select 1 from users")).rows).toHaveLength(0);
  });

  const allWork = { session: 200, accessToken: 200, refreshToken: 200 };

  it.each([
    {
      flow: "browser",
      attempt: async (appFetch: typeof fetch) =>
        submitLogin(createBrowser(appFetch), appUrl("/auth/sign-in"), "dave@contractor.example"),
    },
    {
      flow: "MCP",
      attempt: async (appFetch: typeof fetch) =>
        beginMcpSignIn(appFetch, createTestOAuthClient(), "dave@contractor.example"),
    },
  ])("a refused $flow sign-in ends the access that the account had", async ({ attempt }) => {
    const statusesOfDave = await signInBothWays("dave@contractor.example");
    const statusesOfBob = await signInBothWays("bob@example.com");

    await attempt(await startServer(getDb, parseConfig({ ...withoutRule, ORG_GROUP: "staff" })));

    await expect(statusesOfDave()).resolves.toStrictEqual({
      session: 401,
      accessToken: 401,
      refreshToken: 400,
    });
    await expect(statusesOfBob()).resolves.toStrictEqual(allWork);
  });

  it.each([
    ["cancelled", { error: "access_denied" }],
    ["forged", { code: "forged" }],
  ])("a %s sign-in ends no access", async (_outcome, params) => {
    const statuses = await signInBothWays("dave@contractor.example");
    const browse = createBrowser(
      await startServer(getDb, parseConfig({ ...withoutRule, ORG_GROUP: "staff" })),
      (url) => url.href.startsWith(oidcSettingsOf(config).issuer.href),
    );
    const { url } = await browse(appUrl(signInAtProviderPath("/", "oidc")));

    await browse(callbackUrl({ state: url.searchParams.get("state") ?? "", ...params }));

    await expect(statuses()).resolves.toStrictEqual(allWork);
  });

  it("an MCP client learns that the account was refused", async () => {
    const appFetch = await startServer(getDb, parseConfig({ ...withoutRule, ORG_GROUP: "staff" }));
    const { landing } = await beginMcpSignIn(
      appFetch,
      createTestOAuthClient(),
      "dave@contractor.example",
    );

    expect(landing.url.searchParams.get("error")).toBe("access_denied");
  });

  it.each([
    [{}, /exactly one of/],
    [{ ORG_GROUP: "staff", ORG_ADMIN_CLAIM: "email" }, /ORG_ADMIN_CLAIM must be/],
  ])("a configuration with %o is refused", (rule, error) => {
    expect(() => parseConfig({ ...withoutRule, ...rule })).toThrow(error);
  });
});

const latestSession = async () => {
  const { rows } = await getDb().$client.query<{ id_hash: string }>(
    "select id_hash from browser_sessions order by signed_in_at desc limit 1",
  );
  const session = await createPostgresSessionStore(getDb()).getSession(rows[0]?.id_hash ?? "");
  if (!session) throw new Error("There is no session");
  return session;
};

describe("org admins", () => {
  it("an admin can act on their own org only", async () => {
    const { principal } = await signInToApp(await startServer(getDb), "alice@example.com");
    const otherOrgId = crypto.randomUUID();

    const session = await latestSession();
    expect(authorizeOrg(session, principal.orgId)).toBe("allowed");
    expect(authorizeOrg(session, otherOrgId)).toBe("refused");
  });

  it("a user without the admin claim is refused", async () => {
    const { principal } = await signInToApp(await startServer(getDb), "bob@example.com");
    expect(authorizeOrg(await latestSession(), principal.orgId)).toBe("refused");
  });
});
