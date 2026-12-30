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

export const proposeSharingInputSchema = z
  .object({
    diorama_id,
    emails: z
      .array(emailSchema)
      .max(maxProposedPeople)
      .refine(
        (emails) => new Set(emails.map((email) => email.toLowerCase())).size === emails.length,
        "Give each email once",
      )
      .default([])
      .describe("Members of the organization. Only those the user named."),
    everyone: z
      .boolean()
      .default(false)
      .describe("Share with everyone in the organization. Only if the user asked for that."),
    suggested_role: guestRoleSchema
      .default("viewer")
      .describe("The role the user asked for, if they did. They can change it when they approve."),
  })
  .refine(({ emails, everyone }) => emails.length > 0 || everyone, {
    error: "Give emails, everyone or both",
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
});

export type SharingProposal = z.infer<typeof sharingProposalSchema>;
