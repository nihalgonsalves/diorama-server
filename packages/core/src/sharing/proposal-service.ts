import type { Principal } from "../auth/principal.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";

import type { ProposedAccess, SharingProposalStore } from "./proposal-store.ts";

export const proposalLifetime = Temporal.Duration.from({ minutes: 15 });

export const proposalRateLimit = { count: 10, per: Temporal.Duration.from({ minutes: 1 }) };

export const createAgentProposalService =
  ({ dioramas, proposals }: { dioramas: DioramaStore; proposals: SharingProposalStore }) =>
  (principal: Principal, grantId: string) => {
    const getAllowed = dioramaAuthorizer(dioramas, principal);

    return {
      propose: async (dioramaId: string, additions: ProposedAccess[]) => {
        const access = await getAllowed(dioramaId, "propose_sharing");
        if (access.outcome !== "allowed") return access;
        const id = crypto.randomUUID();
        const saved = await proposals.replacePending(
          access,
          { id, grantId, additions, lifetime: proposalLifetime },
          proposalRateLimit,
        );
        return saved.outcome === "saved"
          ? { outcome: "proposed" as const, id, diorama: access.diorama }
          : saved;
      },

      statusOf: async (dioramaId: string, proposalId: string) => {
        const access = await getAllowed(dioramaId, "propose_sharing");
        if (access.outcome !== "allowed") return access;
        const proposal = await proposals.findOwnLive(access, proposalId);
        if (proposal?.grantId !== grantId || proposal.status === "replaced") {
          return { outcome: "read" as const, status: "ended" as const };
        }
        return { outcome: "read" as const, status: proposal.status };
      },
    };
  };
