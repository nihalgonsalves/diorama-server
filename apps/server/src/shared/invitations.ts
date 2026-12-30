import { guestRoleSchema } from "@diorama-server/core/auth/roles";
import { uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { z } from "zod";

import { dioramaUuidSchema as diorama_id } from "./diorama-tools.ts";
import { emailSchema, maxEmailsPerSearch } from "./sharing.ts";

export const invitationPath = (token: string) => `/invitations/${token}`;

export const unsubscribePath = "/unsubscribe";
export const unsubscribedPath = "/unsubscribed";

export const inviteInputSchema = z.object({
  diorama_id,
  emails: z.array(emailSchema).min(1).max(maxEmailsPerSearch),
  role: guestRoleSchema,
});

export const approveInvitationsInputSchema = inviteInputSchema.extend({
  proposal_id: uuidFromTypeIdSchema("spr"),
});

export const inviteResultSchema = z.object({ unsent: z.array(z.string()) });

export const invitationInputSchema = z.object({
  diorama_id,
  invitation_id: uuidFromTypeIdSchema("inv"),
});

export const acceptInvitationInputSchema = z.object({ token: z.string().max(200) });

export const acceptedInvitationSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("accepted"), path: z.string() }),
  z.object({ outcome: z.enum(["own-invitation", "not-usable"]) }),
]);
