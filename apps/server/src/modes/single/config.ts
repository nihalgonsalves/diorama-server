import { commaListSchema } from "@diorama-server/core/config/comma-list";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { orgSlugSchema } from "@diorama-server/core/orgs/org-store";
import { domainNameSchema } from "@diorama-server/core/urls";
import { z } from "zod";

import type { AdmissionRule } from "./admission.ts";

const reassignableClaims = new Set(["email", "name", "nickname", "preferred_username", "upn"]);

export const singleModeEnvSchema = z
  .object({
    ORG_MODE: z.literal("single").default("single"),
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
    return {
      mode: {
        org: { slug: env.ORG_SLUG, name: env.ORG_NAME },
        admissionRule,
        adminRule: claim !== undefined && values !== undefined ? { claim, values } : undefined,
      },
    };
  });

export type SingleModeConfig = z.output<typeof singleModeEnvSchema>["mode"];
