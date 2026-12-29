import type { DioramaAccess } from "../auth/authorization.ts";

export type CommentEvent = {
  seq: number;
  commentId: string;
  dioramaId: string;
  orgSlug: string;
  threadId: string | undefined;
  versionId: string;
  authorId: string;
  byAgent: boolean;
  createdAt: Temporal.Instant;
};

/** A diorama's comments in commit order. Positions are `seq` values, and 0 is before the first. */
export type CommentEventStore = {
  head: (access: DioramaAccess<"read_comments">) => Promise<number>;
  /** Positions follow commit order, not creation time, so a comment after this position can be older than `since`. */
  positionBefore: (
    access: DioramaAccess<"read_comments">,
    since: Temporal.Instant,
  ) => Promise<number>;
  readAfter: (
    access: DioramaAccess<"read_comments">,
    position: number,
    options: { exceptByGrant: string; limit: number },
  ) => Promise<{ events: CommentEvent[]; position: number; hasMore: boolean }>;
};
