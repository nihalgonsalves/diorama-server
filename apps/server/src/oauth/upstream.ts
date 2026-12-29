import * as oidc from "openid-client";

import type { Config } from "../config.ts";
import { logger } from "../logger.ts";

import { googleIssuer, type IdTokenClaims, idTokenClaimsSchema } from "./id-token.ts";

export type UpstreamLoginOptions = {
  offlineAccess: "if-supported" | "never";
  account: "any" | "ask-which";
};

export type UpstreamLoginChecks = Pick<UpstreamLoginOptions, "account"> & {
  codeVerifier: string;
  nonce: string;
  offlineAccess: "requested" | "not-requested";
};

export type UpstreamRefresh =
  | { type: "claims"; claims: IdTokenClaims; nextRefreshToken: string }
  | { type: "no-claims"; nextRefreshToken: string }
  | { type: "refresh-token-refused" }
  | { type: "failed" };

export type UpstreamIdentityProvider = {
  isConfiguredIssuer: (issuer: string) => boolean;
  startLogin: (
    state: string,
    options: UpstreamLoginOptions,
  ) => Promise<{ url: URL; checks: UpstreamLoginChecks }>;
  finishLogin: (
    callbackUrl: URL,
    checks: UpstreamLoginChecks & { state: string },
  ) => Promise<
    | { type: "signed-in"; claims: IdTokenClaims; refreshToken?: string }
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

const scope = "openid email profile groups";

const offlineAccessOf = ({
  issuer,
  scopes_supported: scopes,
}: oidc.ServerMetadata):
  | { type: "supported"; params: Record<string, string> }
  | { type: "unsupported" } => {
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

const entraTenantPlaceholder = "{tenantid}";

const configuredIssuerCheck = ({ issuer }: oidc.ServerMetadata) => {
  const [beforeTenant = "", afterTenant] = issuer.split(entraTenantPlaceholder);
  return (candidate: string) =>
    afterTenant === undefined
      ? candidate === issuer
      : candidate.startsWith(beforeTenant) && candidate.endsWith(afterTenant);
};

export const discoverUpstream = async (config: Config): Promise<UpstreamIdentityProvider> => {
  const redirectUri = new URL("/auth/callback", config.publicUrl).href;
  const oidcConfig = await oidc.discovery(
    config.oidc.issuer,
    config.oidc.clientId,
    config.oidc.clientSecret,
    undefined,
    config.oidc.allowInsecureHttp
      ? // oxlint-disable-next-line typescript/no-deprecated -- deprecated only as a warning; needed for a plain-HTTP dev issuer
        { execute: [oidc.allowInsecureRequests] }
      : undefined,
  );
  oidcConfig.timeout = upstreamRequestTimeout.total("seconds");
  const offlineAccess = offlineAccessOf(oidcConfig.serverMetadata());
  const accountPrompt = accountPromptOf(oidcConfig.serverMetadata());

  return {
    isConfiguredIssuer: configuredIssuerCheck(oidcConfig.serverMetadata()),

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
          expectedNonce: checks.nonce,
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
      const claims = idTokenClaimsSchema.parse(tokens.claims());
      // Keycloak also issues refresh tokens without offline access, which end with its own session.
      return checks.offlineAccess === "requested" && tokens.refresh_token !== undefined
        ? { type: "signed-in", claims, refreshToken: tokens.refresh_token }
        : { type: "signed-in", claims };
    },

    refresh: async (refreshToken) => {
      try {
        const tokens = await oidc.refreshTokenGrant(oidcConfig, refreshToken);
        const nextRefreshToken = tokens.refresh_token ?? refreshToken;
        const claims = tokens.claims();
        return claims === undefined
          ? { type: "no-claims", nextRefreshToken }
          : { type: "claims", claims: idTokenClaimsSchema.parse(claims), nextRefreshToken };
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
