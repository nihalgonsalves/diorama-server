import type { ProviderAccount } from "@diorama-server/core/auth/principal";
import type { ServerSecrets } from "@diorama-server/core/crypto/keys";

import { logger } from "../logger.ts";

import { createGitHubProvider, type GitHubProviderSettings } from "./github.ts";
import { createStaticProvider, type StaticProviderSettings } from "./static-provider.ts";
import {
  discoverUpstream,
  loggableUpstreamError,
  type OidcProviderSettings,
  type UpstreamIdentityProvider,
} from "./upstream.ts";

export type ProviderSettings =
  | OidcProviderSettings
  | GitHubProviderSettings
  | StaticProviderSettings;

export type IdentityProvider = Pick<UpstreamIdentityProvider, "id" | "name" | "callbackPath"> & {
  connect: () => Promise<UpstreamIdentityProvider>;
  /** `unknown` until the provider has answered: its issuer can be a pattern. */
  issues: (account: ProviderAccount) => "yes" | "unknown";
};

export type IdentityProviders = readonly IdentityProvider[];

const outageRetryDelay = Temporal.Duration.from({ seconds: 10 });

const alwaysConnected = (provider: UpstreamIdentityProvider): IdentityProvider => ({
  ...provider,
  issues: (account) => (provider.isIssuerOf(account) ? "yes" : "unknown"),
  connect: async () => provider,
});

const withoutFinalSlash = (url: string) => url.replace(/\/$/, "");

const oidcProvider = (publicUrl: URL, settings: OidcProviderSettings): IdentityProvider => {
  const { id, name, callbackPath } = settings;
  const configuredIssuer = withoutFinalSlash(settings.issuer.href);
  let connected: UpstreamIdentityProvider | undefined;
  let failure: { error: unknown; retryFrom: Temporal.Instant } | undefined;
  return {
    id,
    name,
    callbackPath,
    issues: (account) =>
      withoutFinalSlash(account.issuer) === configuredIssuer ? "yes" : "unknown",
    // Callers don't share a discovery: on Workers, a request can't wait for another request's I/O.
    connect: async () => {
      if (connected) return connected;
      if (failure && Temporal.Instant.compare(Temporal.Now.instant(), failure.retryFrom) < 0) {
        throw failure.error;
      }
      try {
        connected = await discoverUpstream(publicUrl, settings);
        return connected;
      } catch (error) {
        failure = { error, retryFrom: Temporal.Now.instant().add(outageRetryDelay) };
        logger.error("Reading a provider's configuration failed", {
          providerId: id,
          error: loggableUpstreamError(error),
        });
        throw error;
      }
    },
  };
};

export const createIdentityProviders = (
  publicUrl: URL,
  providers: readonly ProviderSettings[],
  serverSecrets: ServerSecrets,
): IdentityProviders =>
  providers.map((settings) => {
    switch (settings.protocol) {
      case "oidc":
        return oidcProvider(publicUrl, settings);
      case "github":
        return alwaysConnected(createGitHubProvider(publicUrl, settings));
      case "static":
        return alwaysConnected(createStaticProvider(publicUrl, settings, serverSecrets));
      default:
        return settings satisfies never;
    }
  });

class NotTheIssuer extends Error {}

export type IssuerSearch =
  | { type: "found"; provider: UpstreamIdentityProvider }
  | { type: "not-configured" }
  | { type: "unknown" };

export const findIssuer = async (
  providers: IdentityProviders,
  account: ProviderAccount,
): Promise<IssuerSearch> => {
  try {
    const provider = await Promise.any(
      providers.map(async ({ connect }) => {
        const connected = await connect();
        if (!connected.isIssuerOf(account)) throw new NotTheIssuer();
        return connected;
      }),
    );
    return { type: "found", provider };
  } catch (error) {
    const reasons: unknown[] = error instanceof AggregateError ? error.errors : [error];
    return reasons.every((reason) => reason instanceof NotTheIssuer)
      ? { type: "not-configured" }
      : { type: "unknown" };
  }
};

export const isIssuerConfigured = async (providers: IdentityProviders, account: ProviderAccount) =>
  providers.some(({ issues }) => issues(account) === "yes") ||
  (await findIssuer(providers, account)).type !== "not-configured";
