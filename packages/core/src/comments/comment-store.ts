import type { Anchor } from "@diorama-server/protocol/anchors";

import type { DioramaAccess, Refusal } from "../auth/authorization.ts";

export type StoredComment = {
  id: string;
  dioramaId: string;
  versionId: string;
  versionNumber: number;
  /** The thread's first comment. `undefined` for that comment itself. */
  threadId: string | undefined;
  author: { id: string; name: string | undefined; email: string | undefined };
  agent: string | undefined;
  viaApp: string | undefined;
  body: string;
  anchor: Anchor | undefined;
  createdAt: Temporal.Instant;
  resolvedAt: Temporal.Instant | undefined;
};

export type CommentRef = Pick<StoredComment, "id" | "dioramaId" | "versionId" | "threadId"> & {
  authorId: string;
};

export type CommentingAgent = { name: string; grantId: string };

export type NewComment = {
  versionId: string;
  threadId: string | undefined;
  agent: CommentingAgent | undefined;
  viaApp: string | undefined;
  body: string;
  anchor: Anchor | undefined;
};

export type CommentStore = {
  getRefs: (ids: readonly string[]) => Promise<CommentRef[]>;
  /** Threads with their replies, oldest first. */
  listForDiorama: (
    access: DioramaAccess<"read_comments">,
    filter: { versionId?: string | undefined; unresolvedOnly: boolean },
  ) => Promise<StoredComment[]>;
  /**
   * Returns `not-found` if the version or the thread is not one of the diorama's. Returns `rate-limited` if the
   * author wrote `limit.count` comments since `limit.since`. The store checks and writes in one step.
   */
  create: (
    access: DioramaAccess<"comment">,
    comment: NewComment,
    limit: { count: number; since: Temporal.Instant },
  ) => Promise<{ outcome: "created"; id: string } | { outcome: "rate-limited" } | Refusal>;
  setResolved: (
    access: DioramaAccess<"resolve_comment">,
    threadId: string,
    resolved: boolean,
  ) => Promise<{ outcome: "changed" } | Refusal>;
  /** Deletes only a comment by the principal. Deleting a thread deletes its replies. */
  delete: (
    access: DioramaAccess<"comment">,
    id: string,
  ) => Promise<{ outcome: "deleted" } | Refusal>;
};
