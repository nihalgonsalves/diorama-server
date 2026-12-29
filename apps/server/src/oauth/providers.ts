import { createGitHubProvider, type GitHubProviderSettings } from "./github.ts";
import {
  discoverUpstream,
  type OidcProviderSettings,
  type UpstreamIdentityProvider,
} from "./upstream.ts";

export type ProviderSettings = OidcProviderSettings | GitHubProviderSettings;

export type IdentityProviders = readonly UpstreamIdentityProvider[];

const connectProvider = async (publicUrl: URL, settings: ProviderSettings) => {
  switch (settings.protocol) {
    case "oidc":
      return discoverUpstream(publicUrl, settings);
    case "github":
      return createGitHubProvider(publicUrl, settings);
    default:
      return settings satisfies never;
  }
};

export const connectProviders = async (
  publicUrl: URL,
  providers: readonly ProviderSettings[],
): Promise<IdentityProviders> =>
  Promise.all(providers.map(async (settings) => connectProvider(publicUrl, settings)));
