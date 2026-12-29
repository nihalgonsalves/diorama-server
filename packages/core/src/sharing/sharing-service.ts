import type { Principal } from "../auth/principal.ts";
import type { GuestRole } from "../auth/roles.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";

import { subjectKey } from "./sharing-changes.ts";
import type { AccessEntry, SharingStore } from "./sharing-store.ts";

export const personSearchLimit = { count: 30, per: Temporal.Duration.from({ minutes: 1 }) };

const invalid = (message: string) => ({ outcome: "invalid" as const, message });

export const createSharingService =
  ({ dioramas, sharing }: { dioramas: DioramaStore; sharing: SharingStore }) =>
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
        { baseVersion, entries }: { baseVersion: number; entries: readonly AccessEntry[] },
      ) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;
        const subjects = new Set(entries.map(({ subject }) => subjectKey(subject)));
        if (subjects.size !== entries.length) {
          return invalid("A person, or everyone, can have only one role");
        }
        if (subjects.has(access.diorama.ownerId)) {
          return invalid("The owner already has every permission");
        }
        return sharing.saveSharing(access, { baseVersion, entries });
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

      leave: async (dioramaId: string) => {
        const access = await getAllowed(dioramaId, "read");
        if (access.outcome !== "allowed") return access;
        return sharing.removeOwnAccess(access);
      },
    };
  };
