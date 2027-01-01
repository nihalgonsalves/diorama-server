import type { RecordedSignIn } from "@diorama-server/core/auth/member-store";
import type {
  AuthorizationRequest,
  GrantLimits,
  IssuedTokenHashes,
  OAuthStore,
  UserAuthorization,
} from "@diorama-server/core/auth/oauth-store";
import { type OrgMember, type SignedInMember, signInOf } from "@diorama-server/core/auth/principal";
import { createKeyedHash, type ServerSecrets } from "@diorama-server/core/crypto/keys";
import { generateSecret, hashSecret, verifyPkceS256 } from "@diorama-server/core/crypto/secrets";
import {
  generateConnection,
  generateRefreshToken,
  generateToken,
  readRefreshToken,
  refreshTokenFrom,
  tokenFrom,
} from "@diorama-server/core/crypto/tokens";
import { zValidator } from "@hono/zod-validator";
import {
  checkResourceAllowed,
  type OAuthClientInformationFull,
  OAuthError,
  OAuthErrorCode,
  type OAuthMetadata,
  type OAuthTokens,
} from "@modelcontextprotocol/server";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { z } from "zod";

import { favicon, versionedImagePath } from "../assets/app-images.ts";
import { accessLifetime } from "../auth/access-lifetime.ts";
import type { SignInContinuation } from "../auth/pending-login.ts";
import { type ProviderChecks, retryFailedAfter } from "../auth/provider-checks.ts";
import { isFromAnotherSite } from "../auth/same-origin.ts";
import type { BrowserSessions } from "../auth/session.ts";
import type { UpstreamLogin, UpstreamSignInResult } from "../auth/upstream-login.ts";
import type { Config } from "../config.ts";
import { type ConsentBrowser, consentPath, otherAccountPath, type Pages } from "../http/pages.ts";
import { keepOpener } from "../http/security-headers.ts";
import type { Mode } from "../modes/mode.ts";

import { type ClientMetadataResolver, isClientMetadataUrl } from "./client-metadata.ts";
import type { ClientNames } from "./client-names.ts";
import type { PendingConsents } from "./pending-consents.ts";
import { recognisedClient } from "./recognised-clients.ts";
import { isLoopbackHttp, redirectUriMatches } from "./redirect-uris.ts";
import { createClientIdCodec, registrationSchema } from "./registered-clients.ts";
import type { UpstreamLoginOptions } from "./upstream.ts";

const browserAfter = async (
  start: { type: "started" } | { type: "already-live"; principal: OrgMember },
  { principal }: SignedInMember,
  providerNameOf: UpstreamLogin["providerNameOf"],
): Promise<ConsentBrowser> => {
  if (start.type === "started") return { type: "just-signed-in" };
  return start.principal.id === principal.id
    ? { type: "already-signed-in" }
    : {
        type: "signed-in-as-another",
        principal: start.principal,
        provider: await providerNameOf(start.principal),
      };
};

const codeTtl = Temporal.Duration.from({ minutes: 1 });
const accessTokenTtl = Temporal.Duration.from({ hours: 1 });
const askProviderAgainAfter = Temporal.Duration.from({ minutes: 5 });
const refreshReplayWindow = Temporal.Duration.from({ seconds: 60 });
const maxGrantsPerUser = 50;
const maxBodyBytes = 64 * 1024;

const authorizeClientSchema = z.object({
  client_id: z.string().min(1).max(2048),
  redirect_uri: z.string().min(1).max(200),
});

const authorizeParamsSchema = z.object({
  response_type: z.literal("code"),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(256).optional(),
  resource: z.string().optional(),
  provider: z.string().optional(),
  account: z.enum(["any", "ask-which"]).catch("any"),
});

const signInChoiceUrl = (
  { clientId, redirectUri, codeChallenge, state, resource }: AuthorizationRequest,
  choice: { provider?: string; account: UpstreamLoginOptions["account"] },
) =>
  `/oauth/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    ...(state !== undefined && { state }),
    resource,
    ...choice,
  }).toString()}`;

const consentFormSchema = z.object({
  consent_id: z.string().min(1),
  decision: z.enum(["approve", "deny"]),
  shares_from_chat: z.literal("on").optional(),
  sends_feedback: z.literal("on").optional(),
});

const otherAccountSchema = consentFormSchema.pick({ consent_id: true });

const tokenRequestSchema = z.discriminatedUnion("grant_type", [
  z.object({
    grant_type: z.literal("authorization_code"),
    code: z.string().min(1),
    redirect_uri: z.string().min(1),
    client_id: z.string().min(1),
    code_verifier: z.string().min(43).max(128),
    resource: z.string().optional(),
  }),
  z.object({
    grant_type: z.literal("refresh_token"),
    refresh_token: z.string().min(1),
    client_id: z.string().min(1),
    resource: z.string().optional(),
  }),
]);

const revocationRequestSchema = z.object({
  token: z.string().min(1),
  client_id: z.string().min(1),
});

const isOlderThanHalf = (signedInAt: Temporal.Instant, maxAge: Temporal.Duration) =>
  signedInAt.until(Temporal.Now.instant()).total("seconds") > maxAge.total("seconds") / 2;

const oauthError = (c: Context, code: OAuthErrorCode, message: string, status: 400 | 413 = 400) =>
  c.json(new OAuthError(code, message).toResponseObject(), status);

const browserMismatch = (c: Context) =>
  c.text("This sign-in was started in another browser, or has expired.", 400);

const unknownClient = (c: Context) => c.text("Unknown client or redirect URI.", 400);

const signInExpired = (c: Context) =>
  c.text("This sign-in has expired. Start again from your MCP client.", 400);

const invalidCode = (c: Context) =>
  oauthError(c, OAuthErrorCode.InvalidGrant, "Invalid authorization code");

const issuedTokens = (accessToken: string, refreshToken: string) => {
  const hashes: IssuedTokenHashes = {
    accessTokenHash: hashSecret(accessToken),
    accessTokenTtl,
    refreshTokenHash: hashSecret(refreshToken),
  };
  return { accessToken, refreshToken, hashes };
};

/** The same refresh token always gives the same tokens, so a replay can give them again without storing them. */
const createTokenDerivation = (secrets: ServerSecrets) => {
  const keyedHash = createKeyedHash(secrets, "refresh-token");
  return async (connection: string, refreshToken: string) => {
    const [access, refresh] = await Promise.all([
      keyedHash(`access\n${refreshToken}`),
      keyedHash(`refresh\n${refreshToken}`),
    ]);
    return issuedTokens(tokenFrom("mcpAccess", access), refreshTokenFrom(connection, refresh));
  };
};

const invalidRefreshToken = (c: Context) =>
  oauthError(c, OAuthErrorCode.InvalidGrant, "Invalid refresh token");

const providerUnavailable = (c: Context) =>
  c.json(
    new OAuthError(
      OAuthErrorCode.TemporarilyUnavailable,
      "The identity provider can't be reached. Try again later with the same refresh token.",
    ).toResponseObject(),
    503,
    { "Retry-After": String(retryFailedAfter.total("seconds")) },
  );

const tokenResponse = (
  c: Context,
  { accessToken, refreshToken }: { accessToken: string; refreshToken: string },
  accessTokenExpiresAt: Temporal.Instant,
) =>
  c.json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.max(
      1,
      Math.round(Temporal.Now.instant().until(accessTokenExpiresAt).total("seconds")),
    ),
    refresh_token: refreshToken,
  } satisfies OAuthTokens);

export const authorizationServerMetadata = (config: Config) =>
  ({
    issuer: config.issuer,
    authorization_endpoint: new URL("/oauth/authorize", config.publicUrl).href,
    token_endpoint: new URL("/oauth/token", config.publicUrl).href,
    registration_endpoint: new URL("/oauth/register", config.publicUrl).href,
    revocation_endpoint: new URL("/oauth/revoke", config.publicUrl).href,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  }) satisfies OAuthMetadata;

export const createAuthorizationServer = ({
  config,
  store,
  pages,
  providerChecks,
  pendingConsents,
  browserSessions,
  upstreamLogin,
  resolveClientMetadata,
  clientNames,
  requesterKey,
  mode,
}: {
  config: Config;
  mode: Pick<Mode, "useExtendsAccess">;
  store: OAuthStore;
  pendingConsents: PendingConsents;
  browserSessions: BrowserSessions;
  providerChecks: ProviderChecks;
  pages: Pages;
  upstreamLogin: UpstreamLogin;
  resolveClientMetadata: ClientMetadataResolver;
  clientNames: ClientNames;
  requesterKey: (c: Context) => string;
}) => {
  const clientIds = createClientIdCodec(config.serverSecrets);
  const deriveTokens = createTokenDerivation(config.serverSecrets);
  const findClient = async (c: Context, clientId: string) =>
    isClientMetadataUrl(clientId)
      ? resolveClientMetadata(clientId, { sentFor: requesterKey(c) })
      : clientIds.read(clientId);

  const grantLimits: GrantLimits = {
    lifetime: accessLifetime,
    startsAgainAt: mode.useExtendsAccess ? "each-use" : "provider-confirmation",
    fromSignIn: config.mcpGrantMaxAge,
  };

  const isForeignResource = (resource: string | undefined) =>
    resource !== undefined &&
    !checkResourceAllowed({ requestedResource: resource, configuredResource: config.mcpUrl });

  const clientUrl = (redirectUri: string, params: Record<string, string | undefined>) => {
    const url = new URL(redirectUri);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
    url.searchParams.set("iss", config.issuer);
    return url.href;
  };

  const redirectToClient = (
    c: Context,
    redirectUri: string,
    params: Record<string, string | undefined>,
  ) => c.redirect(clientUrl(redirectUri, params), 303);

  const onlyFaviconPolicy = [
    "default-src 'none'",
    `img-src ${new URL(favicon.path, config.publicUrl).href}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

  /**
   * Browsers check every redirect after a form against its page's `form-action`, and a client's
   * callback can redirect to any origin.
   */
  const leaveFormForClient = async (
    c: Context,
    { redirectUri, state }: AuthorizationRequest,
    params: { code: string } | { error: OAuthErrorCode },
  ) => {
    c.header("cache-control", "no-store");
    c.header("refresh", `0; url=${clientUrl(redirectUri, { ...params, state })}`);
    c.header("content-security-policy", onlyFaviconPolicy);
    return c.html(`<!doctype html><link rel="icon" href="${await versionedImagePath(favicon)}">`);
  };

  const redirectWithError = (
    c: Context,
    { redirectUri, state }: AuthorizationRequest,
    error: OAuthErrorCode,
    description?: string,
  ) => redirectToClient(c, redirectUri, { error, error_description: description, state });

  const signInAtProvider = async (
    c: Context,
    request: AuthorizationRequest,
    account: UpstreamLoginOptions["account"],
    providerId?: string,
  ) => {
    const beginning = await upstreamLogin.begin(
      c,
      { kind: "mcp", request },
      { providerId, account },
    );
    switch (beginning.type) {
      case "redirect":
        return c.redirect(beginning.url, 303);
      case "request-too-long":
        return redirectWithError(c, request, OAuthErrorCode.InvalidRequest);
      case "provider-unavailable":
        return redirectWithError(c, request, OAuthErrorCode.TemporarilyUnavailable);
      case "choice-needed":
        return pages.renderSignIn(c, {
          choices: upstreamLogin.choices(c, (provider) =>
            signInChoiceUrl(request, { provider, account }),
          ),
          reason: { type: "connecting", client: await clientNames(request.clientId) },
        });
      default:
        return beginning satisfies never;
    }
  };

  const askForConsent = async (
    c: Context,
    request: AuthorizationRequest,
    member: SignedInMember,
    sessionIdHash: string,
    browser: ConsentBrowser,
    account: RecordedSignIn["account"],
  ): Promise<
    | { type: "asked"; response: Response }
    | { type: "access-ended-since-sign-in" }
    | { type: "session-ended" }
  > => {
    const opening = await pendingConsents.open(c, sessionIdHash, {
      request,
      ...signInOf(member),
    });
    switch (opening.type) {
      case "access-ended-since-sign-in":
      case "session-ended":
        return opening;
      case "opened": {
        const redirectUrl = new URL(request.redirectUri);
        const response = await pages.renderConsent(c, {
          consentId: opening.consentId,
          client: await clientNames(request.clientId),
          recognisedAs: recognisedClient(request),
          returnsTo: { origin: redirectUrl.origin, isThisComputer: isLoopbackHttp(redirectUrl) },
          principal: member.principal,
          provider: await upstreamLogin.providerNameOf(member.principal),
          account,
          browser,
        });
        return { type: "asked", response };
      }
      default:
        return opening satisfies never;
    }
  };

  const withPendingConsent = async (
    c: Context,
    consentId: string,
    answer: (authorization: UserAuthorization) => Promise<Response>,
  ) => {
    const consent = await pendingConsents.take(c, consentId);
    switch (consent.type) {
      case "not-from-this-browser":
        return browserMismatch(c);
      case "expired":
        return signInExpired(c);
      case "taken":
        return answer(consent.authorization);
      default:
        return consent satisfies never;
    }
  };

  const reusableSession = async (
    c: Context,
  ): Promise<
    { type: "reusable"; member: SignedInMember; idHash: string } | { type: "sign-in-needed" }
  > => {
    const session = await browserSessions.liveSession(c);
    if (
      !session ||
      (config.mcpGrantMaxAge && isOlderThanHalf(session.signedInAt, config.mcpGrantMaxAge))
    ) {
      return { type: "sign-in-needed" };
    }
    const standing = await providerChecks.check(session.principal, {
      confirmedWithin: askProviderAgainAfter,
    });
    switch (standing) {
      case "confirmed":
      case "unavailable":
        return { type: "reusable", member: session, idHash: session.idHash };
      case "unverifiable":
      case "unavailable-too-long":
      case "access-ended":
        return { type: "sign-in-needed" };
      default:
        return standing satisfies never;
    }
  };

  const finishSignIn = async (
    c: Context,
    { request }: Extract<SignInContinuation, { kind: "mcp" }>,
    result: UpstreamSignInResult,
  ) => {
    if (result.outcome === "not-admitted") {
      return redirectWithError(
        c,
        request,
        OAuthErrorCode.AccessDenied,
        "This account is not allowed to sign in.",
      );
    }
    if (result.outcome !== "signed-in") {
      return redirectWithError(
        c,
        request,
        result.outcome === "refused" && result.upstreamError === "access_denied"
          ? OAuthErrorCode.AccessDenied
          : OAuthErrorCode.ServerError,
      );
    }

    const accessEnded = () => redirectWithError(c, request, OAuthErrorCode.ServerError);
    const start = await browserSessions.startSessionUnlessOneIsLive(c, result);
    if (start.type === "access-ended-since-sign-in") return accessEnded();
    const asking = await askForConsent(
      c,
      request,
      result,
      start.idHash,
      await browserAfter(start, result, upstreamLogin.providerNameOf),
      result.account,
    );
    switch (asking.type) {
      case "access-ended-since-sign-in":
      case "session-ended":
        return accessEnded();
      case "asked":
        return asking.response;
      default:
        return asking satisfies never;
    }
  };

  const answerConsent = async (
    c: Context,
    authorization: UserAuthorization,
    form: z.infer<typeof consentFormSchema>,
  ) => {
    const { request } = authorization;
    if (form.decision === "deny") {
      return leaveFormForClient(c, request, { error: OAuthErrorCode.AccessDenied });
    }

    const code = generateSecret();
    const codeSaving = await store.saveAuthorizationCode(
      hashSecret(code),
      {
        ...authorization,
        sharesFromChat: form.shares_from_chat === "on",
        // While feedback is off, the page doesn't ask, and the default applies.
        sendsFeedback: !config.feedbackEnabled || form.sends_feedback === "on",
      },
      codeTtl,
    );
    switch (codeSaving) {
      case "access-ended-since-sign-in":
        return signInExpired(c);
      case "saved":
        return leaveFormForClient(c, request, { code });
      default:
        return codeSaving satisfies never;
    }
  };

  const refreshTokens = async (c: Context, clientId: string, refreshToken: string) => {
    const presented = readRefreshToken(refreshToken);
    if (presented.type === "not-a-refresh-token") return invalidRefreshToken(c);
    const { connection } = presented;
    const tokens = await deriveTokens(connection, refreshToken);
    const rotation = await store.rotateRefreshToken(
      {
        clientId,
        connectionHash: hashSecret(connection),
        refreshTokenHash: hashSecret(refreshToken),
      },
      tokens.hashes,
      refreshReplayWindow,
      grantLimits,
    );
    switch (rotation.type) {
      case "refused":
        return invalidRefreshToken(c);
      case "issued":
        return tokenResponse(c, tokens, rotation.accessTokenExpiresAt);
      default:
        return rotation satisfies never;
    }
  };

  const app = new Hono();

  app.use("/oauth/register", cors());
  app.on("ALL", ["/oauth/token", "/oauth/revoke"], cors(), async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  // After CORS, so that clients in browsers can read the refusal.
  app.use(
    "/oauth/*",
    bodyLimit({
      maxSize: maxBodyBytes,
      onError: (c) =>
        oauthError(
          c,
          OAuthErrorCode.InvalidRequest,
          `A request may hold at most ${maxBodyBytes} bytes`,
          413,
        ),
    }),
  );

  app.post(
    "/oauth/register",
    zValidator("json", registrationSchema, (result, c) =>
      result.success
        ? undefined
        : oauthError(
            c,
            result.error.issues.some((issue) => issue.path[0] === "redirect_uris")
              ? OAuthErrorCode.InvalidRedirectUri
              : OAuthErrorCode.InvalidClientMetadata,
            result.error.message,
          ),
    ),
    async (c) => {
      const registration = c.req.valid("json");
      const { clientId, issuedAt } = await clientIds.issue(registration);

      return c.json(
        {
          client_id: clientId,
          client_id_issued_at: issuedAt,
          client_name: registration.client_name,
          redirect_uris: registration.redirect_uris,
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        } satisfies OAuthClientInformationFull,
        201,
      );
    },
  );

  app.get(
    "/oauth/authorize",
    keepOpener,
    zValidator("query", authorizeClientSchema, (result, c) =>
      result.success ? undefined : unknownClient(c),
    ),
    async (c) => {
      const { client_id: clientId, redirect_uri: redirectUri } = c.req.valid("query");
      const client = await findClient(c, clientId);
      if (!client?.redirectUris.some((registered) => redirectUriMatches(registered, redirectUri))) {
        return unknownClient(c);
      }

      // Validated here rather than by middleware: errors are redirected to the client, so it must be verified first.
      const params = authorizeParamsSchema.safeParse(c.req.query());
      if (!params.success) {
        return redirectToClient(c, redirectUri, {
          error: OAuthErrorCode.InvalidRequest,
          state: c.req.query("state"),
        });
      }
      if (isForeignResource(params.data.resource)) {
        return redirectToClient(c, redirectUri, {
          error: OAuthErrorCode.InvalidTarget,
          state: params.data.state,
        });
      }

      const request: AuthorizationRequest = {
        clientId: client.clientId,
        redirectUri,
        codeChallenge: params.data.code_challenge,
        state: params.data.state,
        resource: config.mcpUrl.href,
      };

      const { account } = params.data;
      const provider = isFromAnotherSite(c) ? undefined : params.data.provider;
      if (upstreamLogin.isProvider(provider) || account === "ask-which") {
        return signInAtProvider(c, request, account, provider);
      }

      const session = await reusableSession(c);
      switch (session.type) {
        case "sign-in-needed":
          return signInAtProvider(c, request, "any");
        case "reusable": {
          const asking = await askForConsent(
            c,
            request,
            session.member,
            session.idHash,
            { type: "already-signed-in" },
            "existing",
          );
          switch (asking.type) {
            case "access-ended-since-sign-in":
            case "session-ended":
              return signInAtProvider(c, request, "any");
            case "asked":
              return asking.response;
            default:
              return asking satisfies never;
          }
        }
        default:
          return session satisfies never;
      }
    },
  );

  app.get(
    otherAccountPath,
    keepOpener,
    zValidator("query", otherAccountSchema, (result, c) =>
      result.success ? undefined : browserMismatch(c),
    ),
    async (c) =>
      withPendingConsent(c, c.req.valid("query").consent_id, async ({ request }) =>
        c.redirect(signInChoiceUrl(request, { account: "ask-which" }), 303),
      ),
  );

  app.post(
    consentPath,
    keepOpener,
    zValidator("form", consentFormSchema, (result, c) =>
      result.success ? undefined : browserMismatch(c),
    ),
    async (c) => {
      const form = c.req.valid("form");
      return withPendingConsent(c, form.consent_id, async (authorization) =>
        answerConsent(c, authorization, form),
      );
    },
  );

  app.post(
    "/oauth/token",
    zValidator("form", tokenRequestSchema, (result, c) =>
      result.success
        ? undefined
        : oauthError(c, OAuthErrorCode.InvalidRequest, result.error.message),
    ),
    async (c) => {
      const body = c.req.valid("form");

      if (isForeignResource(body.resource)) {
        return oauthError(c, OAuthErrorCode.InvalidTarget, "Unknown resource");
      }

      if (body.grant_type === "refresh_token") {
        const { client_id: clientId, refresh_token: refreshToken } = body;
        const owner = await store.findAccountOfRefreshToken({
          clientId,
          refreshTokenHash: hashSecret(refreshToken),
        });
        if (owner.type === "not-current") return refreshTokens(c, clientId, refreshToken);

        const standing = await providerChecks.check(owner.account, {
          confirmedWithin: askProviderAgainAfter,
        });
        switch (standing) {
          case "access-ended":
            return invalidRefreshToken(c);
          case "unavailable-too-long":
            return providerUnavailable(c);
          case "confirmed":
          case "unverifiable":
          case "unavailable":
            return refreshTokens(c, clientId, refreshToken);
          default:
            return standing satisfies never;
        }
      }

      const authorization = await store.takeAuthorizationCode(hashSecret(body.code));
      if (
        !authorization ||
        authorization.request.clientId !== body.client_id ||
        authorization.request.redirectUri !== body.redirect_uri ||
        !verifyPkceS256(body.code_verifier, authorization.request.codeChallenge)
      ) {
        return invalidCode(c);
      }
      const connection = generateConnection();
      const tokens = issuedTokens(generateToken("mcpAccess"), generateRefreshToken(connection));
      const { request, ...signIn } = authorization;
      const grant = await store.createGrant(
        {
          ...signIn,
          clientId: request.clientId,
          resource: request.resource,
          connectionHash: hashSecret(connection),
          limits: grantLimits,
          maxGrantsPerUser,
        },
        tokens.hashes,
      );
      switch (grant.type) {
        case "access-ended-since-sign-in":
          return invalidCode(c);
        case "created":
          return tokenResponse(c, tokens, grant.accessTokenExpiresAt);
        default:
          return grant satisfies never;
      }
    },
  );

  app.post(
    "/oauth/revoke",
    zValidator("form", revocationRequestSchema, (result, c) =>
      result.success
        ? undefined
        : oauthError(c, OAuthErrorCode.InvalidRequest, result.error.message),
    ),
    async (c) => {
      const { client_id: clientId, token } = c.req.valid("form");
      const presented = readRefreshToken(token);
      await store.revokeGrant(
        clientId,
        presented.type === "refresh-token"
          ? { connectionHash: hashSecret(presented.connection) }
          : { accessTokenHash: hashSecret(token) },
      );
      return c.body(null, 200);
    },
  );

  return { routes: app, finishSignIn };
};
