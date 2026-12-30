import { z } from "zod";

import type { DioramaAccess, Refusal } from "../auth/authorization.ts";
import { guestRoleSchema } from "../auth/roles.ts";

export const proposedAccessSchema = z.object({
  to: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("everyone") }),
    z.object({ kind: z.literal("email"), email: z.string() }),
  ]),
  role: guestRoleSchema,
});

export const proposedAdditionsSchema = z.array(proposedAccessSchema);

export type ProposedAccess = z.infer<typeof proposedAccessSchema>;

export const emailsIn = (additions: readonly ProposedAccess[]) =>
  additions.flatMap(({ to }) => (to.kind === "email" ? [to.email] : []));

export const proposalStatuses = ["pending", "approved", "denied", "replaced"] as const;

export type ProposalStatus = (typeof proposalStatuses)[number];

export type SharingProposal = {
  grantId: string;
  clientId: string;
  additions: ProposedAccess[];
  status: ProposalStatus;
};

export const keepDecisionsFor = Temporal.Duration.from({ hours: 24 });

export type NewProposal = Pick<SharingProposal, "grantId" | "additions"> & {
  id: string;
  lifetime: Temporal.Duration;
};

export type SharingProposalStore = {
  replacePending: (
    access: DioramaAccess<"propose_sharing">,
    proposal: NewProposal,
    limit: { count: number; per: Temporal.Duration },
  ) => Promise<{ outcome: "saved" } | { outcome: "rate-limited" } | Refusal>;
  findOwnLive: (
    access: DioramaAccess<"propose_sharing" | "share">,
    proposalId: string,
  ) => Promise<SharingProposal | undefined>;
  /** Changes no access itself. */
  decide: (
    access: DioramaAccess<"share">,
    proposalId: string,
    decision: "approved" | "denied",
  ) => Promise<{ outcome: "decided" } | { outcome: "proposal-ended" } | Refusal>;
  deleteExpired: () => Promise<void>;
};
