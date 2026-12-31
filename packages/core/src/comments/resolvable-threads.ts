import type { DioramaAccess, Forbidden } from "../auth/authorization.ts";
import { mayResolveThread, minimumRoleForAnyThread } from "../auth/diorama-actions.ts";

import type { CommentRef } from "./comment-store.ts";

export type Unresolvable =
  | { id: string; reason: "not-found" }
  | { id: string; reason: "reply"; threadId: string }
  | { id: string; reason: "started-by-someone-else"; refusal: Forbidden };

/** The first of `ids` that `access` does not let the principal resolve. */
export const unresolvableThread = (
  { dioramaId, principal, role }: DioramaAccess<"resolve_comment">,
  ids: readonly string[],
  found: readonly CommentRef[],
): Unresolvable | undefined => {
  const byId = new Map(found.map((comment) => [comment.id, comment]));
  for (const id of ids) {
    const comment = byId.get(id);
    if (comment?.dioramaId !== dioramaId) return { id, reason: "not-found" };
    if (comment.threadId !== undefined) return { id, reason: "reply", threadId: comment.threadId };
    if (!mayResolveThread(role, comment.authorId === principal.id)) {
      return {
        id,
        reason: "started-by-someone-else",
        refusal: {
          outcome: "forbidden",
          role,
          minimumRole: minimumRoleForAnyThread,
        },
      };
    }
  }
  return undefined;
};
