import { sharedRoleSchema } from "@diorama-server/core/auth/roles";
import { orgKinds } from "@diorama-server/core/orgs/org-store";
import { typeIdSchema, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { z } from "zod";

import { dioramaUuidSchema as diorama_id } from "./diorama-tools.ts";

const personSchema = z.object({
  user_id: typeIdSchema("usr"),
  name: z.string().optional(),
  email: z.string().optional(),
});

export type Person = z.infer<typeof personSchema>;

const everyoneSchema = z.object({ kind: z.literal("everyone") });

const storedEntrySchema = z.object({
  subject: z.discriminatedUnion("kind", [
    personSchema.extend({ kind: z.literal("person") }),
    everyoneSchema,
  ]),
  role: sharedRoleSchema,
});

export const dioramaSharingSchema = z.object({
  version: z.int(),
  org_name: z.string(),
  org_kind: z.enum(orgKinds),
  owner: personSchema,
  entries: z.array(storedEntrySchema),
});

export type DioramaSharing = z.infer<typeof dioramaSharingSchema>;

export type AccessSubject = z.infer<typeof storedEntrySchema>["subject"];

const maxEntries = 500;

export const saveSharingInputSchema = z.object({
  diorama_id,
  base_version: z.int().min(0),
  entries: z
    .array(
      z.object({
        subject: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("person"), user_id: uuidFromTypeIdSchema("usr") }),
          everyoneSchema,
        ]),
        role: sharedRoleSchema,
      }),
    )
    .max(maxEntries),
});

export const emailSchema = z.string().trim().pipe(z.email().max(320));

export const maxEmailsPerSearch = 20;

export const findPeopleInputSchema = z.object({
  diorama_id,
  emails: z.array(emailSchema).min(1).max(maxEmailsPerSearch),
});

const foundPersonSchema = personSchema.extend({
  email_verified: z.boolean(),
  member_since: z.string(),
});

export const foundPeopleSchema = z.object({
  matches: z.array(z.object({ email: z.string(), people: z.array(foundPersonSchema) })),
});

export type EmailMatch = z.infer<typeof foundPeopleSchema>["matches"][number];

export const notMembersDataSchema = z.object({ user_ids: z.array(typeIdSchema("usr")) });
