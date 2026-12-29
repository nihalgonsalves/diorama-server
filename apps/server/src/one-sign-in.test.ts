import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeEach, describe, expect, inject, it } from "vitest";
import { z } from "zod";

import {
  answerConsent,
  approveConsent,
  beginMcpSignIn,
  callClientInfo,
  config as defaultConfig,
  consentIn,
  createBrowser,
  createClientBrowser,
  createTestOAuthClient,
  createUpstream,
  letTimePass,
  oidcSettingsOf,
  onlyProviderUrlIn,
  requestAuthorization,
  startServer,
  submitLogin,
  testEnv,
} from "../test/testing.ts";

import { parseConfig } from "./config.ts";
import { otherAccountPath } from "./http/pages.ts";

const getDb = useTestDatabase();

const env = { ...testEnv, OIDC_ISSUER: inject("persistentOidcIssuer") };
const config = parseConfig(env);
const appUrl = (path: string) => new URL(path, config.publicUrl);

const carol = "carol@example.com";

const query = async <Row extends Record<string, unknown>>(text: string) =>
  (await getDb().$client.query<Row>(text)).rows;

beforeEach(async () => {
  await query("delete from users");
});

type Browser = ReturnType<typeof createBrowser>;

const signedInBrowser = async (appFetch: typeof fetch, login = carol) => {
  const browse = createClientBrowser(appFetch);
  await submitLogin(browse, appUrl("/auth/sign-in?return_to=/api/me"), login);
  return browse;
};

const signedInAs = async (browse: Browser) => {
  const { response } = await browse(appUrl("/api/me"));
  return response.status === 401
    ? "nobody"
    : z.object({ email: z.string() }).parse(await response.json()).email;
};

const emailOfGrant = async (
  appFetch: typeof fetch,
  oauthClient: ReturnType<typeof createTestOAuthClient>,
) => (await callClientInfo(oauthClient, appFetch)).principal.email;

const startAuthorization = async (appFetch: typeof fetch, browse: Browser) => {
  const oauthClient = createTestOAuthClient();
  const landing = await browse(await requestAuthorization(appFetch, oauthClient));
  return { oauthClient, landing };
};

const otherAccountUrl = (consentId: string) =>
  appUrl(`${otherAccountPath}?${new URLSearchParams({ consent_id: consentId }).toString()}`);

const daysUntilGrantEnds = async () => {
  const [grant] = await query<{ days: number; signed_in_days_ago: number }>(
    `select extract(epoch from expires_at - now())::float8 / 86400 as days,
            extract(epoch from now() - signed_in_at)::float8 / 86400 as signed_in_days_ago
     from grants`,
  );
  if (!grant) throw new Error("There is no grant");
  return grant;
};

describe("a person who is signed in to the app connects an MCP client", () => {
  it("without signing in again, and the grant ends 30 days after the provider's new answer", async () => {
    const { upstream, refresh } = await createUpstream(config);
    const appFetch = await startServer(getDb, config, upstream);
    const browse = await signedInBrowser(appFetch);
    await letTimePass(getDb(), { minutes: 30 });

    const { oauthClient, landing } = await startAuthorization(appFetch, browse);
    const consent = await consentIn(landing.response);
    expect(refresh).toHaveBeenCalledOnce();
    expect(consent.principal.email).toBe(carol);
    await expect(query("select 1 from grants")).resolves.toHaveLength(0);

    await approveConsent(appFetch, browse, oauthClient, consent.consentId);
    await expect(emailOfGrant(appFetch, oauthClient)).resolves.toBe(carol);
    const grant = await daysUntilGrantEnds();
    expect(grant.days).toBeCloseTo(30, 2);
    expect(grant.signed_in_days_ago).toBeCloseTo(1 / 48, 3);
  });

  it("during an outage, with a grant that ends 30 days after the last answer", async () => {
    const { upstream } = await createUpstream(config, () => async () => ({ type: "failed" }));
    const appFetch = await startServer(getDb, config, upstream);
    const browse = await signedInBrowser(appFetch);
    await letTimePass(getDb(), { hours: 12 });

    const { oauthClient, landing } = await startAuthorization(appFetch, browse);
    const { consentId } = await consentIn(landing.response);
    await approveConsent(appFetch, browse, oauthClient, consentId);

    expect((await daysUntilGrantEnds()).days).toBeCloseTo(29.5, 2);
  });

  it.each([
    {
      when: "the provider can't confirm the account",
      env: {},
      before: async () => {
        await query("update accounts set sealed_refresh_token = null");
        await letTimePass(getDb(), { minutes: 30 });
      },
    },
    {
      when: "little is left of MCP_GRANT_MAX_DAYS since the sign-in",
      env: { MCP_GRANT_MAX_DAYS: "4" },
      before: async () => letTimePass(getDb(), { days: 3 }),
    },
  ])("by signing in again if $when", async ({ env: changes, before }) => {
    const appFetch = await startServer(getDb, parseConfig({ ...env, ...changes }));
    const browse = await signedInBrowser(appFetch);
    await before();
    await expect(signedInAs(browse)).resolves.toBe(carol);

    const { landing } = await startAuthorization(appFetch, browse);

    const { url } = await browse(await onlyProviderUrlIn(landing.response));
    expect(url.origin).toBe(oidcSettingsOf(config).issuer.origin);
  });

  it("but sees no consent if their access ended", async () => {
    const { upstream } = await createUpstream(config, () => async () => ({
      type: "refresh-token-refused",
    }));
    const appFetch = await startServer(getDb, config, upstream);
    const browse = await signedInBrowser(appFetch);
    await letTimePass(getDb(), { minutes: 30 });

    const { landing } = await startAuthorization(appFetch, browse);

    const { url } = await browse(await onlyProviderUrlIn(landing.response));
    expect(url.origin).toBe(oidcSettingsOf(config).issuer.origin);
    await expect(query("select 1 from pending_consents")).resolves.toHaveLength(0);
    await expect(signedInAs(browse)).resolves.toBe("nobody");
  });

  it("and signing out of the app ends the consent", async () => {
    const appFetch = await startServer(getDb, config);
    const browse = await signedInBrowser(appFetch);
    const { landing } = await startAuthorization(appFetch, browse);
    const { consentId } = await consentIn(landing.response);

    await browse(appUrl("/auth/logout"), {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });

    expect((await answerConsent(browse, consentId)).response.status).toBe(400);
    await expect(query("select 1 from pending_consents")).resolves.toHaveLength(0);
  });

  it("however often the page is opened, with a bounded number of consents", async () => {
    const appFetch = await startServer(getDb, config);
    const browse = await signedInBrowser(appFetch);
    const oauthClient = createTestOAuthClient();
    const authorizationUrl = await requestAuthorization(appFetch, oauthClient);
    const consents = [];
    for (let opened = 0; opened < 12; opened += 1) {
      consents.push(await consentIn((await browse(authorizationUrl)).response));
    }

    await expect(query("select 1 from pending_consents")).resolves.toHaveLength(10);
    expect((await answerConsent(browse, consents[0]?.consentId ?? "")).response.status).toBe(400);
    await approveConsent(appFetch, browse, oauthClient, consents.at(-1)?.consentId ?? "");
  });
});

describe("a person who signs in to connect an MCP client", () => {
  it("is also signed in to the app, whether or not they allow the client", async () => {
    const appFetch = await startServer(getDb, config);
    const { browse, landing } = await beginMcpSignIn(appFetch, createTestOAuthClient(), carol);
    await expect(signedInAs(browse)).resolves.toBe(carol);
    const consent = await consentIn(landing.response);
    expect(consent.browser).toStrictEqual({ type: "just-signed-in" });

    await answerConsent(browse, consent.consentId, "deny");

    await expect(signedInAs(browse)).resolves.toBe(carol);
    await expect(query("select 1 from browser_sessions")).resolves.toHaveLength(1);
  });
});

describe("using another account for an MCP client", () => {
  const alice = "alice@example.com";
  const bob = "bob@example.com";
  const { issuer } = oidcSettingsOf(defaultConfig);

  it("gives the client that account, and the browser keeps its own", async () => {
    const appFetch = await startServer(getDb);
    const browse = await signedInBrowser(appFetch, alice);
    const { oauthClient, landing } = await startAuthorization(appFetch, browse);
    const first = await consentIn(landing.response);

    const { response } = await submitLogin(browse, otherAccountUrl(first.consentId), bob);
    const second = await consentIn(response);

    expect(second.principal.email).toBe(bob);
    expect(second.browser).toMatchObject({
      type: "signed-in-as-another",
      principal: { email: alice },
    });
    expect((await answerConsent(browse, first.consentId)).response.status).toBe(400);
    await approveConsent(appFetch, browse, oauthClient, second.consentId);
    await expect(emailOfGrant(appFetch, oauthClient)).resolves.toBe(bob);
    await expect(signedInAs(browse)).resolves.toBe(alice);
  });

  it("asks the provider for a sign-in, and goes on without asking if it refuses that", async () => {
    const appFetch = await startServer(getDb);
    let stopAtProvider = false;
    const browse = createBrowser(appFetch, (url) => stopAtProvider && url.origin === issuer.origin);
    await submitLogin(browse, appUrl("/auth/sign-in?return_to=/api/me"), alice);
    const { landing } = await startAuthorization(appFetch, browse);
    const { consentId } = await consentIn(landing.response);

    stopAtProvider = true;
    const { response: picker } = await browse(otherAccountUrl(consentId));
    const { url: asked } = await browse(await onlyProviderUrlIn(picker));
    expect(asked.searchParams.get("prompt")).toBe("login");

    const refusal = new URLSearchParams({
      state: asked.searchParams.get("state") ?? "",
      error: "invalid_request",
    });
    const { url: retried } = await browse(appUrl(`/auth/callback?${refusal.toString()}`));
    expect(retried.origin).toBe(issuer.origin);
    expect(retried.searchParams.has("prompt")).toBe(false);

    stopAtProvider = false;
    const { response } = await submitLogin(browse, retried, bob);
    expect((await consentIn(response)).principal.email).toBe(bob);
  });
});
