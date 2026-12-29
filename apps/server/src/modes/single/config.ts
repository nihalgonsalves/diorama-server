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
    ORG_MODE: z.literal("single").optional(),
    OIDC_ISSUER: httpUrlSchema(),
    OIDC_CLIENT_ID: z.string().min(1),
    OIDC_CLIENT_SECRET: z.string().min(1),
    OIDC_PROVIDER_NAME: z.string().trim().min(1).optional(),
    OIDC_ALLOW_INSECURE_HTTP: z.stringbool().default(false),
    ORG_NAME: z.string().trim().min(1),
    ORG_SLUG: orgSlugSchema,
    ORG_EMAIL_DOMAINS: commaListSchema(domainNameSchema).optional(),
    ORG_GROUP: z.string().min(1).optional(),
    ORG_TRUST_ALL_USERS: z.stringbool().default(false),
    ORG_ADMIN_CLAIM: z
      .string()
      .min(1)
      .refine(
        (claim) => !reassignableClaims.has(claim),
        "ORG_ADMIN_CLAIM must be a claim that only the identity provider's admins control, such as groups or roles",
      )
      .optional(),
    ORG_ADMIN_VALUES: jsonCodec(z.array(z.string().min(1)).min(1)).optional(),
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
