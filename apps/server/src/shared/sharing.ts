import { guestRoleSchema, sharedRoleSchema } from "@diorama-server/core/auth/roles";
import { orgKinds } from "@diorama-server/core/orgs/org-store";
import { maxSharingEntries } from "@diorama-server/core/sharing/sharing-changes";
import { typeIdSchema, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { z } from "zod";

import { dioramaUuidSchema as diorama_id } from "./diorama-tools.ts";

export const personSchema = z.object({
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

const guestSchema = personSchema.extend({
  role: guestRoleSchema,
  invited_email: z.string().optional(),
});

export type Guest = z.infer<typeof guestSchema>;

const pendingInvitationSchema = z.object({
  id: typeIdSchema("inv"),
  email: z.string(),
  role: guestRoleSchema,
  was_sent: z.boolean(),
  expires_at: z.string(),
});

export type PendingInvitation = z.infer<typeof pendingInvitationSchema>;

export const dioramaSharingSchema = z.object({
  version: z.int(),
  org_name: z.string(),
  org_kind: z.enum(orgKinds),
  owner: personSchema,
  entries: z.array(storedEntrySchema),
  guests: z.array(guestSchema),
  invitations: z.array(pendingInvitationSchema),
});

export type DioramaSharing = z.infer<typeof dioramaSharingSchema>;

export type AccessSubject = z.infer<typeof storedEntrySchema>["subject"];

export const saveSharingInputSchema = z.object({
  diorama_id,
  base_version: z.int().min(0),
  proposal_id: uuidFromTypeIdSchema("spr").optional(),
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
    .max(maxSharingEntries),
});

export const guestInputSchema = z.object({
  diorama_id,
  user_id: uuidFromTypeIdSchema("usr"),
});

export const guestRoleInputSchema = guestInputSchema.extend({ role: guestRoleSchema });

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
