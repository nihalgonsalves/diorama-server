import { guestRoleSchema } from "@diorama-server/core/auth/roles";
import {
  proposalStatuses,
  proposedAdditionsSchema,
} from "@diorama-server/core/sharing/proposal-store";
import { typeIdSchema, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { z } from "zod";

import { clientNameSchema } from "./connected-apps.ts";
import { dioramaUuidSchema as diorama_id } from "./diorama-tools.ts";
import { emailSchema } from "./sharing.ts";

const maxProposedPeople = 10;

const proposal_id = uuidFromTypeIdSchema("spr");

const emailsSchema = z
  .array(emailSchema)
  .max(maxProposedPeople)
  .refine(
    (emails) => new Set(emails.map((email) => email.toLowerCase())).size === emails.length,
    "Give each email once",
  );

const suggested_role = guestRoleSchema
  .default("viewer")
  .describe("The role the user asked for, if they did. They can change it when they approve.");

export const proposeSharingInputSchema = z
  .object({
    diorama_id,
    emails: emailsSchema
      .default([])
      .describe("Members of the organisation. Only those the user named."),
    everyone: z
      .boolean()
      .default(false)
      .describe("Share with everyone in the organisation. Only if the user asked for that."),
    suggested_role,
  })
  .refine(({ emails, everyone }) => emails.length > 0 || everyone, {
    error: "Give emails, everyone or both",
  });

export const proposeInvitationsInputSchema = z.object({
  diorama_id,
  emails: emailsSchema
    .min(1)
    .describe("The people to invite. Only addresses that the user gave you: never guess one."),
  suggested_role,
});

export const proposalIdInputSchema = z.object({ diorama_id, proposal_id });

export const agentProposalSchema = z.object({
  proposal_id: typeIdSchema("spr"),
  status: z.enum(["pending", "approved", "denied", "ended"]),
  message: z.string(),
  review_url: z.string().optional(),
});

export const sharingProposalSchema = z.object({
  client: clientNameSchema,
  additions: proposedAdditionsSchema,
  status: z.enum(proposalStatuses),
  new_emails: z.array(z.string()).optional(),
});

export type SharingProposal = z.infer<typeof sharingProposalSchema>;
