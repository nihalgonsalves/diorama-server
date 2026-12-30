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
    people: z
      .array(z.object({ email: emailSchema, role: guestRoleSchema }))
      .max(maxProposedPeople)
      .refine(
        (people) => new Set(people.map(({ email }) => email.toLowerCase())).size === people.length,
        "Give each person once",
      )
      .default([])
      .describe("Members of the organization, by email. Only those the user named."),
    everyone: guestRoleSchema
      .optional()
      .describe("The role for everyone in the organization. Only if the user asked for that."),
  })
  .refine(({ people, everyone }) => people.length > 0 || everyone !== undefined, {
    error: "Give people, everyone or both",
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
