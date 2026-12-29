import type { CommentEventStore } from "@diorama-server/core/events/comment-event-store";
import { and, asc, eq, gt, gte, isNotNull, isNull, lte, min, ne, or } from "drizzle-orm";

import type { Database } from "./database.ts";
import { isTrue } from "./expressions.ts";
import { commentFeeds, comments, dioramas, orgs, users } from "./schema.ts";

export const lastCommentSeq = async (db: Database, dioramaId: string) => {
  const [feed] = await db
    .select({ seq: commentFeeds.seq })
    .from(commentFeeds)
    .where(eq(commentFeeds.dioramaId, dioramaId));
  return feed?.seq ?? 0;
};

export const createSqliteCommentEventStore = (db: Database): CommentEventStore => {
  const head: CommentEventStore["head"] = async ({ dioramaId }) => lastCommentSeq(db, dioramaId);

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
          byAgent: isTrue(isNotNull(comments.agent)),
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
