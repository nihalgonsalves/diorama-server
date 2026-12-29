import { jsonCodec } from "@diorama-server/core/json-codec";
import { httpUrlSchema } from "@diorama-server/core/urls";
import { z } from "zod";

import { googleIssuer } from "../../oauth/id-token.ts";
import type { ProviderSettings } from "../../oauth/providers.ts";

const singleModeOnly = z
  .undefined({
    error:
      "This setting is only for ORG_MODE=single. With ORG_MODE=hosted, anyone with an account at a configured provider can sign up.",
  })
  .optional();

const providerShape = {
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  replacementUrl: httpUrlSchema().optional(),
};

const providerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("google"), ...providerShape }),
  z.strictObject({ type: z.literal("github"), ...providerShape }),
]);

const settingsFrom = (provider: z.output<typeof providerSchema>): ProviderSettings => {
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
    HOSTED_PROVIDER_CONFIG: jsonCodec(
      z
        .array(providerSchema)
        .min(1)
        .refine(
          (providers) => new Set(providers.map(({ type }) => type)).size === providers.length,
          {
            error: "List each provider type at most once",
          },
        ),
      // A JSON parse error can quote the client secrets.
      { parserMessage: "hidden" },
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
  .transform(({ HOSTED_PROVIDER_CONFIG }) => ({
    mode: {
      kind: "hosted" as const,
      providers: HOSTED_PROVIDER_CONFIG.map(settingsFrom),
    },
  }));
