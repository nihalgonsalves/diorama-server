import type { CommentEventStore } from "@diorama-server/core/events/comment-event-store";
import { and, asc, eq, gt, gte, isNull, lte, min, ne, or, sql } from "drizzle-orm";

import type { Database } from "./database.ts";
import { commentFeeds, comments, dioramas, orgs, users } from "./schema.ts";

export const createPostgresCommentEventStore = (db: Database): CommentEventStore => {
  const head: CommentEventStore["head"] = async ({ dioramaId }) => {
    const [feed] = await db
      .select({ seq: commentFeeds.seq })
      .from(commentFeeds)
      .where(eq(commentFeeds.dioramaId, dioramaId));
    return feed?.seq ?? 0;
  };

  return {
    head,

    positionBefore: async (access, since) => {
      const [first] = await db
        .select({ seq: min(comments.seq) })
        .from(comments)
        .where(and(eq(comments.dioramaId, access.dioramaId), gte(comments.createdAt, since)));
      return first?.seq == null ? head(access) : first.seq - 1;
    },

    readAfter: async (access, position, { exceptByGrant, limit }) => {
      // Read first: every comment up to it has committed, and later ones wait for the next read.
      const upTo = await head(access);
      const rows = await db
        .select({
          seq: comments.seq,
          commentId: comments.id,
          dioramaId: comments.dioramaId,
          orgSlug: orgs.slug,
          threadId: comments.threadId,
          versionId: comments.versionId,
          authorId: users.id,
          byAgent: sql<boolean>`${comments.agent} is not null`,
          createdAt: comments.createdAt,
        })
        .from(comments)
        .innerJoin(users, eq(users.id, comments.authorId))
        .innerJoin(dioramas, eq(dioramas.id, comments.dioramaId))
        .innerJoin(orgs, eq(orgs.id, dioramas.orgId))
        .where(
          and(
            eq(comments.dioramaId, access.dioramaId),
            gt(comments.seq, position),
            lte(comments.seq, upTo),
            or(isNull(comments.agentGrantId), ne(comments.agentGrantId, exceptByGrant)),
          ),
        )
        .orderBy(asc(comments.seq))
        .limit(limit + 1);
      const events = rows
        .slice(0, limit)
        .map(({ threadId, ...row }) => Object.assign(row, { threadId: threadId ?? undefined }));
      const hasMore = rows.length > limit;
      return {
        events,
        hasMore,
        position: hasMore ? (events.at(-1)?.seq ?? position) : Math.max(position, upTo),
      };
    },
  };
};
