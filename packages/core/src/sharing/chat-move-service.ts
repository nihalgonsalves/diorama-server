import { authorize } from "../auth/authorization.ts";
import type { OrgMember } from "../auth/principal.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";
import type { OrgStore } from "../orgs/org-store.ts";
import type { createSpaceService } from "../orgs/space-service.ts";

import type { SharingGrant } from "./proposal-service.ts";
import type { SharingStore } from "./sharing-store.ts";

/** Moves for apps: only a person's own dioramas, and only into a space. */
export const createChatMoveService =
  ({
    dioramas,
    sharing,
    orgs,
    spacesFor,
  }: {
    dioramas: DioramaStore;
    sharing: SharingStore;
    orgs: Pick<OrgStore, "getOrg">;
    spacesFor: ReturnType<typeof createSpaceService>;
  }) =>
  (principal: OrgMember, grant: SharingGrant | undefined) => {
    const getAllowed = dioramaAuthorizer(dioramas, principal);

    const listSpaces = async () => {
      const [listed, org] = await Promise.all([
        spacesFor({ principal, orgRole: "member" }, principal.orgId).list("usable"),
        orgs.getOrg(principal.orgId),
      ]);
      return listed.outcome === "listed" ? { ...listed, orgName: org.name } : listed;
    };

    const getMovable = async (dioramaId: string) => {
      const access = await getAllowed(dioramaId, "move");
      if (access.outcome !== "allowed") return access;
      const { diorama } = access;
      return grant?.sharesFromChat === true && diorama.owner.type === "person"
        ? authorize(principal, "share", diorama)
        : { outcome: "needs-browser" as const, diorama };
    };

    return {
      listSpaces,

      prepare: async (dioramaId: string) => {
        const movable = await getMovable(dioramaId);
        if (movable.outcome !== "allowed") return movable;
        const listed = await listSpaces();
        return listed.outcome === "listed"
          ? { ...listed, outcome: "ready" as const, diorama: movable.diorama }
          : listed;
      },

      move: async (dioramaId: string, spaceId: string) => {
        const movable = await getMovable(dioramaId);
        if (movable.outcome === "allowed") {
          return sharing.moveDiorama(movable, { type: "space", spaceId });
        }
        const isRepeated =
          movable.outcome === "needs-browser" &&
          movable.diorama.owner.type === "space" &&
          movable.diorama.owner.spaceId === spaceId;
        return isRepeated ? { outcome: "moved" as const } : movable;
      },
    };
  };
