import type { ProviderAccount, UserIdentity } from "@diorama-server/core/auth/principal";
import * as oidc from "openid-client";

import { logger } from "../logger.ts";

import { googleIssuer, idTokenClaimsSchema, identityFrom } from "./id-token.ts";

export type OidcProviderSettings = {
  protocol: "oidc";
  id: string;
  name: string;
  callbackPath: string;
  issuer: URL;
  clientId: string;
  clientSecret: string;
  allowInsecureHttp: boolean;
  scope: string;
  offlineAccess: "if-supported" | "never";
};

export type UpstreamLoginOptions = {
  offlineAccess: "if-supported" | "never";
  account: "any" | "ask-which";
};

export type UpstreamLoginChecks = Pick<UpstreamLoginOptions, "account"> & {
  codeVerifier: string;
  nonce?: string | undefined;
  offlineAccess: "requested" | "not-requested";
};

export type UpstreamUser = {
  identity: UserIdentity;
  claims: Readonly<Record<string, unknown>>;
};

export type UpstreamRefresh =
  | { type: "identified"; user: UpstreamUser; nextRefreshToken: string }
  | { type: "not-identified"; nextRefreshToken: string }
  | { type: "refresh-token-refused" }
  | { type: "failed" };

export type UpstreamIdentityProvider = {
  id: string;
  name: string;
  callbackPath: string;
  isIssuerOf: (account: ProviderAccount) => boolean;
  startLogin: (
    state: string,
    options: UpstreamLoginOptions,
  ) => Promise<{ url: URL; checks: UpstreamLoginChecks }>;
  finishLogin: (
    callbackUrl: URL,
    checks: UpstreamLoginChecks & { state: string },
  ) => Promise<
    | { type: "signed-in"; user: UpstreamUser; refreshToken?: string }
    | { type: "offline-access-refused" }
  >;
  refresh: (refreshToken: string) => Promise<UpstreamRefresh>;
};

export const upstreamRequestTimeout = Temporal.Duration.from({ seconds: 10 });

/** Leaves out `cause`, which can be the whole token response. */
export const loggableUpstreamError = (error: unknown) => {
  if (error instanceof oidc.ResponseBodyError) {
    const { status, error: code, error_description: description } = error;
    return { status, code, description };
  }
  return error instanceof Error ? { name: error.name, message: error.message } : "Unknown error";
};

/** Keycloak sends `not_allowed`, from its token endpoint. */
const scopeRefusals = new Set(["invalid_scope", "not_allowed"]);

export const isOfflineAccessRefusal = (
  { offlineAccess }: Pick<UpstreamLoginChecks, "offlineAccess">,
  error: string,
) => offlineAccess === "requested" && scopeRefusals.has(error);

export const isAccountPromptRefusal = (
  { account }: Pick<UpstreamLoginChecks, "account">,
  error: string,
) => account === "ask-which" && error === "invalid_request";

const entraHosts = new Set([
  "login.microsoftonline.com",
  "login.microsoftonline.us",
  "login.partner.microsoftonline.cn",
]);

const offlineAccessOf = (
  { issuer, scopes_supported: scopes }: oidc.ServerMetadata,
  scope: string,
): { type: "supported"; params: Record<string, string> } | { type: "unsupported" } => {
  if (issuer === googleIssuer) return { type: "supported", params: { access_type: "offline" } };
  return scopes?.includes("offline_access") === true
    ? { type: "supported", params: { scope: `${scope} offline_access` } }
    : { type: "unsupported" };
};

/**
 * Keycloak and Dex accept `select_account`, but can sign in the same account again without asking.
 * Okta doesn't document `select_account`, and Google doesn't document `login`.
 */
const accountPromptOf = ({ issuer, prompt_values_supported: values }: oidc.ServerMetadata) =>
  issuer === googleIssuer ||
  entraHosts.has(new URL(issuer).hostname) ||
  (Array.isArray(values) && values.includes("select_account"))
    ? "select_account"
    : "login";

/** Entra ID's endpoints for several tenants have an issuer with a placeholder. */
const issuerPattern = (issuer: string) =>
  new RegExp(`^${RegExp.escape(issuer).replace(RegExp.escape("{tenantid}"), "[^/]+")}$`);

export const userFrom = (claims: unknown): UpstreamUser => {
  const parsed = idTokenClaimsSchema.parse(claims);
  return { identity: identityFrom(parsed), claims: parsed };
};

export const discoverUpstream = async (
  publicUrl: URL,
  {
    id,
    name,
    callbackPath,
    issuer,
    clientId,
    clientSecret,
    allowInsecureHttp,
    scope,
    offlineAccess: wantedOfflineAccess,
  }: OidcProviderSettings,
): Promise<UpstreamIdentityProvider> => {
  const redirectUri = new URL(callbackPath, publicUrl).href;
  const oidcConfig = await oidc.discovery(issuer, clientId, clientSecret, undefined, {
    // The timeout also applies to requests after the discovery.
    timeout: upstreamRequestTimeout.total("seconds"),
    ...(allowInsecureHttp && {
      // oxlint-disable-next-line typescript/no-deprecated -- deprecated only as a warning; needed for a plain-HTTP dev issuer
      execute: [oidc.allowInsecureRequests],
    }),
  });
  const offlineAccess =
    wantedOfflineAccess === "never"
      ? ({ type: "unsupported" } as const)
      : offlineAccessOf(oidcConfig.serverMetadata(), scope);
  const accountPrompt = accountPromptOf(oidcConfig.serverMetadata());
  const accountIssuer = issuerPattern(oidcConfig.serverMetadata().issuer);

  return {
    id,
    name,
    callbackPath,
    isIssuerOf: (account) => accountIssuer.test(account.issuer),

    startLogin: async (state, options) => {
      const requested = options.offlineAccess === "if-supported" ? offlineAccess : undefined;
      const codeVerifier = oidc.randomPKCECodeVerifier();
      const nonce = oidc.randomNonce();
      const url = oidc.buildAuthorizationUrl(oidcConfig, {
        redirect_uri: redirectUri,
        scope,
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: "S256",
        ...(requested?.type === "supported" && requested.params),
        ...(options.account === "ask-which" && { prompt: accountPrompt }),
      });
      return {
        url,
        checks: {
          codeVerifier,
          nonce,
          offlineAccess: requested?.type === "supported" ? "requested" : "not-requested",
          account: options.account,
        },
      };
    },

    finishLogin: async (callbackUrl, checks) => {
      let tokens;
      try {
        tokens = await oidc.authorizationCodeGrant(oidcConfig, callbackUrl, {
          expectedState: checks.state,
          pkceCodeVerifier: checks.codeVerifier,
          ...(checks.nonce !== undefined && { expectedNonce: checks.nonce }),
          idTokenExpected: true,
        });
      } catch (error) {
        if (
          error instanceof oidc.ResponseBodyError &&
          isOfflineAccessRefusal(checks, error.error)
        ) {
          return { type: "offline-access-refused" };
        }
        throw error;
      }
      const user = userFrom(tokens.claims());
      // Keycloak also issues refresh tokens without offline access, which end with its own session.
      return checks.offlineAccess === "requested" && tokens.refresh_token !== undefined
        ? { type: "signed-in", user, refreshToken: tokens.refresh_token }
        : { type: "signed-in", user };
    },

    refresh: async (refreshToken) => {
      try {
        const tokens = await oidc.refreshTokenGrant(oidcConfig, refreshToken);
        const nextRefreshToken = tokens.refresh_token ?? refreshToken;
        const claims = tokens.claims();
        return claims === undefined
          ? { type: "not-identified", nextRefreshToken }
          : { type: "identified", user: userFrom(claims), nextRefreshToken };
      } catch (error) {
        if (error instanceof oidc.ResponseBodyError && error.error === "invalid_grant") {
          return { type: "refresh-token-refused" };
        }
        logger.error("Asking the provider about an account failed", {
          error: loggableUpstreamError(error),
        });
        return { type: "failed" };
      }
    },
  };
};
