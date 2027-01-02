import { orgMemberSchema } from "@diorama-server/core/auth/principal";
import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { utf8 } from "@diorama-server/core/crypto/encoding";
import type { DioramaService } from "@diorama-server/core/dioramas/diorama-service";
import type { EmailSender } from "@diorama-server/core/email/email-sender";
import type { WebhookSender } from "@diorama-server/core/events/webhook-sender";
import { createHealthChecks } from "@diorama-server/core/http/health-checks";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { createServices } from "@diorama-server/core/services";
import { uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { pingDatabase } from "@diorama-server/storage-postgres/database";
import { createPostgresStores } from "@diorama-server/storage-postgres/stores";
import type { Database } from "@diorama-server/storage-postgres/testing";
import { s3EnvSchema } from "@diorama-server/storage-s3/config";
import { createS3FileStore } from "@diorama-server/storage-s3/file-store";
import {
  Client,
  type ClientOptions,
  type OAuthClientInformationMixed,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type OAuthTokens,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { getContext } from "hono/context-storage";
import { parseSetCookie } from "set-cookie-parser";
import { afterAll, expect, inject, vi } from "vitest";
import { z } from "zod";

import { createMode } from "../src/app-dependencies.ts";
import { createApp } from "../src/app.ts";
import { parseConfig } from "../src/config.ts";
import { createAccountDeletedSender } from "../src/email/account-deleted-email.ts";
import { createInvitationSender } from "../src/email/invitation-email.ts";
import type { PageRenderer } from "../src/http/pages.ts";
import { createIdentityProviders } from "../src/oauth/providers.ts";
import { undiciTransport } from "../src/oauth/undici-transport.ts";
import { discoverUpstream, type UpstreamIdentityProvider } from "../src/oauth/upstream.ts";
import { sha256DigestCodec } from "../src/routes/drafts.ts";
import type { startDraftOutputSchema } from "../src/shared/diorama-tools.ts";
import { createInProcessScheduler } from "../src/webhooks/in-process-scheduler.ts";
import { createWebhookPorts, senderOver } from "../src/webhooks/ports.ts";

const envOfEachMode = {
  NODE_ENV: "test",
  APP_URL: "https://localhost:4000",
  DATABASE_URL: inject("postgresUrl"),
  SERVER_SECRET: "test-secret-that-is-at-least-32-characters",
  TRUSTED_PROXY_HOPS: "1",
  EGRESS_PROXY: "none",
  S3_ENDPOINT: inject("s3Endpoint"),
  S3_BUCKET: "diorama",
  S3_ACCESS_KEY_ID: "diorama-dev",
  S3_SECRET_ACCESS_KEY: "diorama-dev-secret",
};

export const testEnv = {
  ...envOfEachMode,
  ORG_NAME: "Test Org",
  ORG_SLUG: "test-org",
  ORG_TRUST_ALL_USERS: "true",
  ORG_ADMIN_CLAIM: "groups",
  ORG_ADMIN_VALUES: '["admins"]',
  OIDC_ISSUER: inject("oidcIssuer"),
  OIDC_CLIENT_ID: "diorama-dev",
  OIDC_CLIENT_SECRET: "diorama-dev-secret",
  OIDC_ALLOW_INSECURE_HTTP: "true",
};

export const hostedTestEnv = (...providers: object[]) => ({
  ...envOfEachMode,
  ORG_MODE: "hosted",
  EMAIL_FROM: "dioramas@example.com",
  HOSTED_PROVIDER_CONFIG: JSON.stringify(providers),
});

export const dexAsGoogle = (issuer: string) => ({
  type: "google",
  clientId: testEnv.OIDC_CLIENT_ID,
  clientSecret: testEnv.OIDC_CLIENT_SECRET,
  replacementUrl: issuer,
});

export const config = parseConfig(testEnv);

export const fileStore = createS3FileStore(s3EnvSchema.parse(testEnv));

export const oidcSettingsOf = ({ mode }: typeof config) => {
  const settings = mode.providers.find(({ protocol }) => protocol === "oidc");
  if (settings?.protocol !== "oidc") throw new Error("There is no OIDC provider");
  return settings;
};

export const clientRedirectUrl = "http://127.0.0.1:43210/callback";

const clientInfoSchema = z.object({
  principal: z.object({ email: z.string(), groups: z.array(z.string()) }),
  token: z.object({ clientId: z.string() }),
});

export const metadataDocumentClientId = "https://client.example/oauth/client.json";

export const otherSiteRedirectUrl = "https://elsewhere.example/callback";

const fetchClientMetadata = async (url: URL) => ({
  client_id: url.href,
  client_name: "metadata document test",
  redirect_uris: [clientRedirectUrl, new URL("/callback", url).href, otherSiteRedirectUrl],
  // As ChatGPT's document does.
  token_endpoint_auth_method: "private_key_jwt",
  token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
});

export const postMcp = async (serverFetch: typeof fetch, message: unknown, accessToken?: string) =>
  serverFetch(config.mcpUrl, {
    method: "POST",
    headers: {
      ...(accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` }),
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(message),
  });

export const endlessBody = () => ({
  body: new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull: (controller) => {
      controller.enqueue(new Uint8Array(64 * 1024).fill(0x20));
    },
  }),
  duplex: "half" as const,
});

export const createTestOAuthClient = (clientMetadataUrl?: string) => {
  let clientInformation: OAuthClientInformationMixed | undefined;
  let tokens: OAuthTokens | undefined;
  let codeVerifier: string | undefined;
  let discoveryState: OAuthDiscoveryState | undefined;
  let authorizationUrl: URL | undefined;

  const provider: OAuthClientProvider = {
    ...(clientMetadataUrl === undefined ? {} : { clientMetadataUrl }),
    redirectUrl: clientRedirectUrl,
    clientMetadata: {
      client_name: "integration test",
      redirect_uris: [clientRedirectUrl],
      token_endpoint_auth_method: "none",
    },
    clientInformation: () => clientInformation,
    saveClientInformation: (info) => {
      clientInformation = info;
    },
    tokens: () => tokens,
    saveTokens: (saved) => {
      tokens = saved;
    },
    redirectToAuthorization: (url) => {
      authorizationUrl = url;
    },
    saveCodeVerifier: (verifier) => {
      codeVerifier = verifier;
    },
    codeVerifier: () => {
      if (codeVerifier === undefined) throw new Error("No code verifier saved");
      return codeVerifier;
    },
    saveDiscoveryState: (state) => {
      discoveryState = state;
    },
    discoveryState: () => discoveryState,
  };

  return {
    provider,
    authorizationUrl: () => authorizationUrl,
    clientId: () => clientInformation?.client_id ?? clientMetadataUrl,
    refreshToken: () => tokens?.refresh_token,
    accessToken: () => tokens?.access_token,
  };
};

const nextUrlOf = ({ headers }: Response) =>
  headers.get("location") ?? headers.get("refresh")?.replace(/^0; url=/u, "");

export const createBrowser = (
  fetchFn: typeof fetch,
  stopAt: (url: URL) => boolean = () => false,
) => {
  const cookies = new Map<string, Map<string, string>>();

  const send = async (url: URL, init?: RequestInit) => {
    const jar = cookies.get(url.origin) ?? new Map<string, string>();
    cookies.set(url.origin, jar);
    const headers = new Headers(init?.headers);
    headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));

    const response = await fetchFn(url, { ...init, headers, redirect: "manual" });
    for (const cookie of parseSetCookie(response.headers.getSetCookie(), { decodeValues: false })) {
      if (cookie.maxAge !== undefined && cookie.maxAge <= 0) jar.delete(cookie.name);
      else jar.set(cookie.name, cookie.value);
    }
    return response;
  };

  return async (start: URL, init?: RequestInit) => {
    let url = start;
    let response = await send(url, init);
    let nextUrl = nextUrlOf(response);
    while (nextUrl !== undefined) {
      url = new URL(nextUrl, url);
      if (stopAt(url)) break;
      // oxlint-disable-next-line no-await-in-loop -- redirects are followed in order
      response = await send(url);
      nextUrl = nextUrlOf(response);
    }
    return { url, response };
  };
};

const pageRenderer: PageRenderer = {
  render: async (request) => {
    const { pathname, search } = new URL(request.url);
    const { nonce, signedIn, consent, signIn, reviewSignIn, isHomePage } = getContext().get("page");
    return Response.json({
      path: `${pathname}${search}`,
      nonce,
      principal: signedIn?.principal,
      consent,
      signIn,
      reviewSignIn,
      isHomePage,
    });
  },
};

export const renderedPageSchema = z.object({
  path: z.string(),
  nonce: z.string(),
  isHomePage: z.boolean(),
  principal: z.optional(orgMemberSchema),
  consent: z.optional(
    z.object({
      consentId: z.string(),
      client: z.looseObject({ type: z.string() }),
      recognisedAs: z.string(),
      principal: orgMemberSchema,
      provider: z.optional(z.string()),
      account: z.enum(["new", "existing"]),
      browser: z.object({
        type: z.string(),
        principal: z.optional(orgMemberSchema),
        provider: z.optional(z.string()),
      }),
    }),
  ),
  reviewSignIn: z.optional(
    z.object({ state: z.string(), purpose: z.string(), problem: z.optional(z.string()) }),
  ),
  signIn: z.optional(
    z.object({
      choices: z.array(z.object({ name: z.string(), url: z.string(), use: z.string() })),
      reason: z.looseObject({ type: z.string() }),
    }),
  ),
});

const startedDeliveries = new AsyncDisposableStack();
afterAll(async () => startedDeliveries.disposeAsync());

export const startServer = async (
  getDb: () => Database,
  appConfig: typeof config = config,
  upstream?: UpstreamIdentityProvider,
  sendWebhook?: WebhookSender,
  sendEmail?: EmailSender,
): Promise<typeof fetch> => {
  const stores = createPostgresStores(getDb());
  const deliveries = createInProcessScheduler();
  const services = createServices({
    ...stores,
    files: fileStore,
    deliveryScheduler: deliveries.scheduler,
    webhooks: createWebhookPorts(
      appConfig,
      () => sendWebhook ?? senderOver(undiciTransport(undefined)),
    ),
    sendInvitation: sendEmail && createInvitationSender({ config: appConfig, sendEmail }),
  });
  startedDeliveries.use(deliveries.start(services.webhookDeliveries));
  const mode = await createMode(
    appConfig.mode,
    stores.orgs,
    upstream
      ? [{ ...upstream, issues: () => "unknown", connect: async () => upstream }]
      : createIdentityProviders(
          appConfig.publicUrl,
          appConfig.mode.providers,
          appConfig.serverSecrets,
        ),
  );
  const app = createApp({
    config: appConfig,
    mode,
    orgs: stores.orgs,
    store: stores.oauth,
    members: stores.members,
    providerCheckStore: stores.providerChecks,
    sessions: stores.sessions,
    changes: stores.changes,
    accountDeletions: stores.accountDeletions,
    sendAccountDeleted: sendEmail && createAccountDeletedSender({ config: appConfig, sendEmail }),
    invitations: stores.invitations,
    ...services,
    fetchClientMetadata,
    healthChecks: createHealthChecks(async () => pingDatabase(getDb())),
    pageRenderer,
  });
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== appConfig.publicUrl.origin) return fetch(request);
    request.headers.set("host", url.host);
    return app.fetch(request);
  };
};

const createTransport = (
  oauthClient: ReturnType<typeof createTestOAuthClient>,
  serverFetch: typeof fetch,
) =>
  new StreamableHTTPClientTransport(config.mcpUrl, {
    authProvider: oauthClient.provider,
    fetch: serverFetch,
  });

export const callTool = async (client: Client, name: string, args: Record<string, unknown>) =>
  client.callTool({ name, arguments: args });

export const firstText = (result: Awaited<ReturnType<typeof callTool>>) =>
  z.array(z.object({ text: z.string() })).parse(result.content)[0]?.text;

const viewErrorSchema = jsonCodec(z.object({ defined: z.boolean(), code: z.string() }));

export const viewErrorIn = (result: Awaited<ReturnType<typeof callTool>>) => {
  if (result.isError !== true || result.structuredContent !== undefined) {
    throw new Error("Not an error for the view");
  }
  return viewErrorSchema.parse(firstText(result));
};

export const structured = async <T extends z.ZodType>(
  schema: T,
  client: Client,
  name: string,
  args: Record<string, unknown>,
) => {
  const result = await callTool(client, name, args);
  if (result.isError === true) throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
  return schema.parse(result.structuredContent);
};

export const connect = async (
  oauthClient: ReturnType<typeof createTestOAuthClient>,
  serverFetch: typeof fetch,
  options?: ClientOptions,
  names: { name: string; title?: string } = { name: "integration-test" },
) => {
  const client = new Client({ ...names, version: "0.0.0" }, options);
  await client.connect(createTransport(oauthClient, serverFetch));
  return client;
};

export const callClientInfo = async (
  oauthClient: ReturnType<typeof createTestOAuthClient>,
  serverFetch: typeof fetch,
) => {
  const client = await connect(oauthClient, serverFetch);
  const text = firstText(await callTool(client, "get-client-info", {}));
  await client.close();
  return jsonCodec(clientInfoSchema).parse(text ?? "{}");
};

type Refresh = UpstreamIdentityProvider["refresh"];

export const createUpstream = async (
  appConfig: typeof config,
  wrap: (refresh: Refresh) => Refresh = (refresh) => refresh,
) => {
  const dex = await discoverUpstream(appConfig.publicUrl, oidcSettingsOf(appConfig));
  const refresh = vi.fn<Refresh>(wrap(dex.refresh));
  return { upstream: { ...dex, refresh } satisfies UpstreamIdentityProvider, refresh };
};

export const onlyProviderUrlIn = async (response: Response) => {
  const { signIn } = renderedPageSchema.parse(await response.json());
  const [choice, ...others] = signIn?.choices ?? [];
  if (!choice || others.length > 0) throw new Error("The page doesn't offer exactly one provider");
  return new URL(choice.url, config.publicUrl);
};

export const submitLogin = async (
  browse: ReturnType<typeof createBrowser>,
  signInUrl: URL,
  login: string,
) => {
  const start = await browse(signInUrl);
  const loginForm =
    start.url.origin === config.publicUrl.origin
      ? await browse(await onlyProviderUrlIn(start.response))
      : start;
  expect(loginForm.url.origin).not.toBe(config.publicUrl.origin);
  return browse(loginForm.url, {
    method: "POST",
    body: new URLSearchParams({ login, password: "password" }),
  });
};

export const requestAuthorization = async (
  appFetch: typeof fetch,
  oauthClient: ReturnType<typeof createTestOAuthClient>,
) => {
  await expect(connect(oauthClient, appFetch)).rejects.toThrow(UnauthorizedError);
  const authorizationUrl = oauthClient.authorizationUrl();
  if (!authorizationUrl) throw new Error("The client was not sent to sign in");
  return authorizationUrl;
};

export const createClientBrowser = (appFetch: typeof fetch) =>
  createBrowser(appFetch, (url) => url.href.startsWith(clientRedirectUrl));

export const beginMcpSignIn = async (
  appFetch: typeof fetch,
  oauthClient: ReturnType<typeof createTestOAuthClient>,
  login: string,
) => {
  const authorizationUrl = await requestAuthorization(appFetch, oauthClient);
  const browse = createClientBrowser(appFetch);
  return { browse, landing: await submitLogin(browse, authorizationUrl, login) };
};

export const consentIn = async (response: Response) => {
  const page = renderedPageSchema.parse(await response.json());
  expect(page.path).toBe("/oauth/consent");
  if (!page.consent) throw new Error("The page asks for no consent");
  return page.consent;
};

export const answerConsent = async (
  browse: ReturnType<typeof createBrowser>,
  consentId: string,
  decision: "approve" | "deny" = "approve",
  fields: Record<string, string> = {},
) =>
  browse(new URL("/oauth/consent", config.publicUrl), {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin" },
    body: new URLSearchParams({ consent_id: consentId, decision, ...fields }),
  });

export const approveConsent = async (
  appFetch: typeof fetch,
  browse: ReturnType<typeof createBrowser>,
  oauthClient: ReturnType<typeof createTestOAuthClient>,
  consentId: string,
  fields: Record<string, string> = {},
) => {
  const callback = await answerConsent(browse, consentId, "approve", fields);
  expect(callback.url.href.startsWith(clientRedirectUrl)).toBe(true);
  await createTransport(oauthClient, appFetch).finishAuth(callback.url.searchParams);
};

export const signInToMcp = async (
  appFetch: typeof fetch,
  oauthClient: ReturnType<typeof createTestOAuthClient>,
  login: string,
  beforeConsenting: () => Promise<void> = async () => undefined,
  consentFields: Record<string, string> = {},
) => {
  const { browse, landing } = await beginMcpSignIn(appFetch, oauthClient, login);
  const consent = await consentIn(landing.response);
  expect(consent.principal.email).toBe(login);
  await beforeConsenting();
  await approveConsent(appFetch, browse, oauthClient, consent.consentId, consentFields);

  return {
    consent,
    policy: landing.response.headers.get("content-security-policy"),
  };
};

const signedInMemberSchema = orgMemberSchema.extend({
  id: uuidFromTypeIdSchema("usr"),
  orgId: uuidFromTypeIdSchema("org"),
});

export const signInToApp = async (appFetch: typeof fetch, login: string) => {
  // The app's own server doesn't answer for content hosts.
  const browse = createBrowser(appFetch, (url) => url.host.endsWith(config.contentUrl.host));
  await submitLogin(browse, new URL("/auth/sign-in", config.publicUrl), login);
  const me = await browse(new URL("/api/me", config.publicUrl));
  return { browse, principal: signedInMemberSchema.parse(await me.response.json()) };
};

export const publishPage = async (dioramas: DioramaService, content: string) => {
  const result = await dioramas.create({
    files: [{ path: "index.html", content: utf8.encode(content) }],
  });
  if (result.outcome !== "published") throw new Error(`Publishing failed: ${result.outcome}`);
  return result.diorama;
};

export const directivesOf = (policy: string | null) =>
  new Map(
    (policy ?? "")
      .split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name !== undefined && name !== "")
      .map(([name = "", ...values]): [string, string[]] => [name, values]),
  );

export const fileHeaders = async (body: string | Uint8Array<ArrayBuffer>) => {
  const content = typeof body === "string" ? utf8.encode(body) : body;
  return {
    "content-length": String(content.byteLength),
    "content-digest": z.encode(sha256DigestCodec, await sha256Hex(content)),
  };
};

export const putFile = async (
  appFetch: typeof fetch,
  draft: z.infer<typeof startDraftOutputSchema>,
  path: string,
  body: Uint8Array<ArrayBuffer> | string,
) =>
  appFetch(new URL(path, draft.upload_url), {
    method: "PUT",
    body,
    headers: { authorization: draft.authorization, ...(await fileHeaders(body)) },
  });

export const requestRefresh = async (
  serverFetch: typeof fetch,
  clientId: string,
  refreshToken: string,
) =>
  serverFetch(new URL("/oauth/token", config.publicUrl), {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: refreshToken,
    }),
  });

export const letTimePass = async (db: Database, time: Temporal.DurationLike) => {
  const seconds = Temporal.Duration.from(time).total("seconds");
  const passed = (table: string, columns: string[]) =>
    `update ${table} set ${columns
      .map((column) => `${column} = ${column} - interval '${seconds} seconds'`)
      .join(", ")};`;
  await db.$client.query(
    [
      passed("accounts", [
        "last_signed_in_at",
        "access_ended_at",
        "provider_confirmed_at",
        "provider_inconclusive_at",
        "provider_check_failed_at",
        "provider_check_lease_expires_at",
      ]),
      passed("pending_consents", ["signed_in_at", "expires_at"]),
      passed("browser_sessions", ["signed_in_at", "expires_at"]),
      passed("grants", ["signed_in_at", "rotated_at", "created_at", "expires_at"]),
      passed("access_tokens", ["expires_at"]),
    ].join(""),
  );
};
