import { commaListSchema } from "@diorama-server/core/config/comma-list";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { orgSlugSchema } from "@diorama-server/core/orgs/org-store";
import { domainNameSchema, httpUrlSchema } from "@diorama-server/core/urls";
import { z } from "zod";

import type { OidcProviderSettings } from "../../oauth/upstream.ts";

import type { AdmissionRule } from "./admission.ts";

const reassignableClaims = new Set(["email", "name", "nickname", "preferred_username", "upn"]);

export const singleModeEnvSchema = z
  .object({
    ORG_MODE: z
      .literal("single")
      .optional()
      .describe("Organisation model. Fixed for the lifetime of the database."),
    OIDC_ISSUER: httpUrlSchema().describe("OIDC issuer URL."),
    OIDC_CLIENT_ID: z.string().min(1).describe("OIDC client ID."),
    OIDC_CLIENT_SECRET: z.string().min(1).describe("OIDC client secret."),
    OIDC_PROVIDER_NAME: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Sign-in button label. Defaults to `ORG_NAME`."),
    OIDC_ALLOW_INSECURE_HTTP: z
      .stringbool()
      .default(false)
      .describe("Allow HTTP for development only."),
    ORG_NAME: z.string().trim().min(1).describe("Organisation display name."),
    ORG_SLUG: orgSlugSchema.describe(
      "Permanent URL slug. Up to 40 lowercase letters and digits with single hyphens between groups.",
    ),
    ORG_EMAIL_DOMAINS: commaListSchema(domainNameSchema)
      .optional()
      .describe("Comma-separated domains for verified email addresses."),
    ORG_GROUP: z.string().min(1).optional().describe("Required value in the `groups` claim."),
    ORG_TRUST_ALL_USERS: z
      .stringbool()
      .default(false)
      .describe("Admit everyone the provider authenticates."),
    ORG_ADMIN_CLAIM: z
      .string()
      .min(1)
      .refine(
        (claim) => !reassignableClaims.has(claim),
        "ORG_ADMIN_CLAIM must be a claim that only the identity provider's admins control, such as groups or roles",
      )
      .optional()
      .describe("Top-level ID token claim controlled by provider admins."),
    ORG_ADMIN_VALUES: jsonCodec(z.array(z.string().min(1)).min(1))
      .optional()
      .describe('JSON array of values granting admin rights, e.g. `["admins"]`.'),
  })
  .transform((env, ctx) => {
    const rules: AdmissionRule[] = [];
    if (env.ORG_EMAIL_DOMAINS) {
      rules.push({ kind: "email-domains", domains: env.ORG_EMAIL_DOMAINS });
    }
    if (env.ORG_GROUP !== undefined) rules.push({ kind: "group", group: env.ORG_GROUP });
    if (env.ORG_TRUST_ALL_USERS) rules.push({ kind: "all-users" });

    const [admissionRule, ...otherRules] = rules;
    if (!admissionRule || otherRules.length > 0) {
      ctx.addIssue({
        code: "custom",
        message:
          "Set exactly one of ORG_EMAIL_DOMAINS, ORG_GROUP and ORG_TRUST_ALL_USERS. The one you set decides who can sign in.",
      });
      return z.NEVER;
    }

    const { ORG_ADMIN_CLAIM: claim, ORG_ADMIN_VALUES: values } = env;
    if ((claim === undefined) !== (values === undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "Set both ORG_ADMIN_CLAIM and ORG_ADMIN_VALUES, or neither",
      });
      return z.NEVER;
    }
    const provider: OidcProviderSettings = {
      protocol: "oidc",
      id: "oidc",
      name: env.OIDC_PROVIDER_NAME ?? env.ORG_NAME,
      callbackPath: "/auth/callback",
      issuer: new URL(env.OIDC_ISSUER),
      clientId: env.OIDC_CLIENT_ID,
      clientSecret: env.OIDC_CLIENT_SECRET,
      allowInsecureHttp: env.OIDC_ALLOW_INSECURE_HTTP,
      scope: "openid email profile groups",
      offlineAccess: "if-supported",
    };
    return {
      mode: {
        kind: "single" as const,
        providers: [provider],
        org: { slug: env.ORG_SLUG, name: env.ORG_NAME },
        admissionRule,
        adminRule: claim !== undefined && values !== undefined ? { claim, values } : undefined,
      },
    };
  });

export type SingleModeConfig = z.output<typeof singleModeEnvSchema>["mode"];
