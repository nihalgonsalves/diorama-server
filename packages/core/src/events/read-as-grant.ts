import type { OAuthStore } from "../auth/oauth-store.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";

import type { CommentEventStore } from "./comment-event-store.ts";

/** Streams and webhooks check access again before every read, through the grant that subscribed. */
export const createReadAsGrant =
  ({
    dioramas,
    commentEvents,
    grants,
  }: {
    dioramas: DioramaStore;
    commentEvents: CommentEventStore;
    grants: Pick<OAuthStore, "getGrantMember">;
  }) =>
  async (
    { grantId, dioramaId }: { grantId: string; dioramaId: string },
    position: number,
    limit: number,
  ) => {
    const grant = await grants.getGrantMember(grantId);
    if (grant.type === "ended") return { type: "access-ended" as const };
    const { principal } = grant;
    const access = await dioramaAuthorizer(dioramas, principal)(dioramaId, "read_comments");
    if (access.outcome !== "allowed") return { type: "access-ended" as const };
    return {
      type: "read" as const,
      principal,
      ...(await commentEvents.readAfter(access, position, { exceptByGrant: grantId, limit })),
    };
  };

export type ReadAsGrant = ReturnType<typeof createReadAsGrant>;
