import { hostedProviders } from "@diorama-server/core/config/hosted-providers";
import { z } from "zod";

import { googleIssuer } from "../../oauth/id-token.ts";
import type { ProviderSettings } from "../../oauth/providers.ts";

const singleModeOnly = z
  .undefined({
    error:
      "This setting is only for ORG_MODE=single. With ORG_MODE=hosted, anyone with an account at a configured provider can sign up.",
  })
  .optional();

const settingsFrom = (provider: z.output<typeof hostedProviders>[number]): ProviderSettings => {
  const { clientId, clientSecret, replacementUrl } = provider;
  switch (provider.type) {
    case "google": {
      const issuer = new URL(replacementUrl ?? googleIssuer);
      return {
        protocol: "oidc",
        id: "google",
        name: "Google",
        callbackPath: "/auth/callback/google",
        issuer,
        clientId,
        clientSecret,
        allowInsecureHttp: issuer.protocol === "http:",
        scope: "openid email profile",
        offlineAccess: "never",
      };
    }
    case "github":
      return {
        protocol: "github",
        webUrl: new URL(replacementUrl ?? "https://github.com"),
        apiUrl: new URL(replacementUrl ?? "https://api.github.com"),
        clientId,
        clientSecret,
      };
    default:
      return provider satisfies never;
  }
};

export const hostedModeEnvSchema = z
  .object({
    ORG_MODE: z.literal("hosted"),
    NODE_ENV: z.string().optional(),
    EMAIL_FROM: z.email().describe("Sender address for invitations and account notices."),
    HOSTED_PROVIDER_CONFIG: hostedProviders.describe(
      "JSON array of Google or GitHub clients in display order.",
    ),
    ORG_EMAIL_DOMAINS: singleModeOnly,
    ORG_GROUP: singleModeOnly,
    ORG_TRUST_ALL_USERS: singleModeOnly,
    ORG_ADMIN_CLAIM: singleModeOnly,
    ORG_ADMIN_VALUES: singleModeOnly,
  })
  .refine(
    ({ NODE_ENV, HOSTED_PROVIDER_CONFIG }) =>
      NODE_ENV !== "production" ||
      HOSTED_PROVIDER_CONFIG.every(({ replacementUrl }) => replacementUrl === undefined),
    {
      error: "replacementUrl works only outside production",
      path: ["HOSTED_PROVIDER_CONFIG"],
    },
  )
  .transform(({ HOSTED_PROVIDER_CONFIG, EMAIL_FROM }) => ({
    mode: {
      kind: "hosted" as const,
      providers: HOSTED_PROVIDER_CONFIG.map(settingsFrom),
      emailAddress: EMAIL_FROM,
    },
  }));
