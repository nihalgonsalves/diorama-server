import { isOwnedBy } from "../auth/diorama-owner.ts";
import type { Principal } from "../auth/principal.ts";
import type { GuestRole } from "../auth/roles.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";

import type { SharingProposalStore } from "./proposal-store.ts";
import { peopleIn, subjectKey } from "./sharing-changes.ts";
import type { MoveDestination, SharingToSave, SharingStore } from "./sharing-store.ts";

export const personSearchLimit = { count: 30, per: Temporal.Duration.from({ minutes: 1 }) };

const invalid = (message: string) => ({ outcome: "invalid" as const, message });

export const createSharingService =
  ({
    dioramas,
    sharing,
    proposals,
  }: {
    dioramas: DioramaStore;
    sharing: SharingStore;
    proposals: SharingProposalStore;
  }) =>
  (principal: Principal) => {
    const getAllowed = dioramaAuthorizer(dioramas, principal);

    return {
      get: async (dioramaId: string) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;
        return { outcome: "read" as const, ...(await sharing.getSharing(access)) };
      },

      save: async (
        dioramaId: string,
        { baseVersion, entries, approvesProposalId }: SharingToSave,
      ) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;
        const subjects = new Set(entries.map(({ subject }) => subjectKey(subject)));
        if (subjects.size !== entries.length) {
          return invalid("A person, or everyone, can have only one role");
        }
        if (peopleIn(entries).some((userId) => isOwnedBy(access.diorama, userId))) {
          return invalid("The owner already has every permission");
        }
        return sharing.saveSharing(access, { baseVersion, entries, approvesProposalId });
      },

      findPeople: async (dioramaId: string, emails: readonly string[]) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;
        return sharing.findOrgMembersByEmail(access, emails, personSearchLimit);
      },

      setGuestRole: async (dioramaId: string, userId: string, role: GuestRole) => {
        const access = await getAllowed(dioramaId, "share");
        return access.outcome === "allowed" ? sharing.setGuestRole(access, userId, role) : access;
      },

      removeGuest: async (dioramaId: string, userId: string) => {
        const access = await getAllowed(dioramaId, "share");
        return access.outcome === "allowed" ? sharing.removeGuest(access, userId) : access;
      },

      getProposal: async (dioramaId: string, proposalId: string) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;
        const proposal = await proposals.findOwnLive(access, proposalId);
        return proposal
          ? { outcome: "read" as const, proposal }
          : { outcome: "proposal-ended" as const };
      },

      denyProposal: async (dioramaId: string, proposalId: string) => {
        const access = await getAllowed(dioramaId, "share");
        return access.outcome === "allowed"
          ? proposals.decide(access, proposalId, "denied")
          : access;
      },

      leave: async (dioramaId: string) => {
        const access = await getAllowed(dioramaId, "read");
        if (access.outcome !== "allowed") return access;
        return sharing.removeOwnAccess(access);
      },

      ownerToMoveFrom: async (dioramaId: string) => {
        const access = await getAllowed(dioramaId, "move");
        return access.outcome === "allowed"
          ? { outcome: "read" as const, owner: access.diorama.owner }
          : access;
      },

      move: async (dioramaId: string, to: MoveDestination) => {
        const access = await getAllowed(dioramaId, "move");
        return access.outcome === "allowed" ? sharing.moveDiorama(access, to) : access;
      },
    };
  };
