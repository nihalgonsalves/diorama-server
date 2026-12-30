import { type DioramaAccess, notFound } from "@diorama-server/core/auth/authorization";
import type {
  CommentRef,
  CommentStore,
  StoredComment,
} from "@diorama-server/core/comments/comment-store";
import { unresolvableThread } from "@diorama-server/core/comments/resolvable-threads";
import { anchorSchema } from "@diorama-server/protocol/anchors";
import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  not,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { holdDioramaUntilTransactionEnds, recheckAccess } from "./access.ts";
import { notifyChanges } from "./change-feed.ts";
import { emailWithin, versionOf } from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { existsIn, now, valueFor } from "./expressions.ts";
import { dioramaVersions, commentFeeds, comments, users } from "./schema.ts";

const threads = alias(comments, "threads");
const replies = alias(comments, "replies");

const selectComments = (db: Database, viewerOrgId: string) =>
  db
    .select({
      id: comments.id,
      dioramaId: comments.dioramaId,
      versionId: comments.versionId,
      versionNumber: dioramaVersions.number,
      threadId: comments.threadId,
      authorId: comments.authorId,
      authorName: users.name,
      authorEmail: emailWithin(viewerOrgId),
      agent: comments.agent,
      viaApp: comments.viaApp,
      body: comments.body,
      anchor: comments.anchor,
      createdAt: comments.createdAt,
      resolvedAt: comments.resolvedAt,
    })
    .from(comments)
    .leftJoin(users, eq(users.id, comments.authorId))
    .innerJoin(dioramaVersions, eq(dioramaVersions.id, comments.versionId))
    .leftJoin(threads, eq(threads.id, comments.threadId));

type Row = Awaited<ReturnType<ReturnType<typeof selectComments>["execute"]>>[number];

const contentOf = (row: Row) =>
  row.authorId === null || row.body === null
    ? { type: "deleted" as const }
    : {
        type: "written" as const,
        author: {
          id: row.authorId,
          name: row.authorName ?? undefined,
          email: row.authorEmail ?? undefined,
        },
        agent: row.agent ?? undefined,
        viaApp: row.viaApp ?? undefined,
        body: row.body,
      };

/** Anchors came from pages; one that no longer parses is dropped rather than trusted. */
const commentFromRow = (row: Row): StoredComment => {
  const anchor = row.anchor === null ? undefined : anchorSchema.safeParse(row.anchor);
  return {
    id: row.id,
    dioramaId: row.dioramaId,
    versionId: row.versionId,
    versionNumber: row.versionNumber,
    threadId: row.threadId ?? undefined,
    ...contentOf(row),
    anchor: anchor?.success === true ? anchor.data : undefined,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt ?? undefined,
  };
};

export const resolveThreads = async (
  tx: Transaction,
  { dioramaId, principal }: DioramaAccess<"resolve_comment">,
  ids: string[],
) => {
  const changed = await tx
    .update(comments)
    .set({ resolvedAt: now, resolvedBy: principal.id })
    .where(
      and(
        inArray(comments.id, ids),
        eq(comments.dioramaId, dioramaId),
        isNull(comments.threadId),
        isNull(comments.resolvedAt),
      ),
    )
    .returning({ id: comments.id });
  if (changed.length > 0) await notifyChanges(tx, [{ subjectId: dioramaId, topic: "comments" }]);
};

const nextSeq = async (tx: Transaction, dioramaId: string) => {
  const [feed] = await tx
    .insert(commentFeeds)
    .values({ dioramaId, seq: 1 })
    .onConflictDoUpdate({
      target: commentFeeds.dioramaId,
      set: { seq: sql`${commentFeeds.seq} + 1` },
    })
    .returning({ seq: commentFeeds.seq });
  if (!feed) throw new Error("Numbering a comment returned no row");
  return feed.seq;
};

const withoutContent = {
  authorId: null,
  agent: null,
  agentGrantId: null,
  viaApp: null,
  body: null,
  anchor: null,
  resolvedBy: null,
};

/** Replies and deletions take locks that conflict, so a deletion can't miss a new reply and delete it. */
const lockThread = async (
  tx: Transaction,
  { dioramaId, threadId }: { dioramaId: string; threadId: string },
  strength: "key share" | "update",
) => {
  const [thread] = await tx
    .select({ id: comments.id })
    .from(comments)
    .where(
      and(eq(comments.id, threadId), eq(comments.dioramaId, dioramaId), isNull(comments.threadId)),
    )
    .for(strength);
  return thread !== undefined;
};

const refsOf = async (
  db: Database | Transaction,
  ids: readonly string[],
): Promise<CommentRef[]> => {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: comments.id,
      dioramaId: comments.dioramaId,
      versionId: comments.versionId,
      threadId: comments.threadId,
      authorId: comments.authorId,
    })
    .from(comments)
    .where(inArray(comments.id, [...ids]));
  return rows.map(({ threadId, authorId, ...row }) =>
    Object.assign(row, { threadId: threadId ?? undefined, authorId: authorId ?? undefined }),
  );
};

const deleteOwn = async (
  tx: Transaction,
  { id, dioramaId, threadId = id }: CommentRef,
  authorId: string,
) => {
  if (!(await lockThread(tx, { dioramaId, threadId }, "update"))) return notFound;
  const isOwnComment = and(
    eq(comments.id, id),
    eq(comments.dioramaId, dioramaId),
    eq(comments.authorId, authorId),
  );
  const hasRepliesByOthers = existsIn(
    replies,
    and(eq(replies.threadId, id), ne(replies.authorId, authorId)),
  );
  const emptied = await tx
    .update(comments)
    .set(withoutContent)
    .where(and(isOwnComment, hasRepliesByOthers))
    .returning({ id: comments.id });
  const deleted = await tx.delete(comments).where(isOwnComment).returning({ id: comments.id });
  if (emptied.length + deleted.length === 0) return notFound;
  await tx
    .delete(comments)
    .where(
      and(
        eq(comments.id, threadId),
        isNull(comments.authorId),
        not(existsIn(replies, eq(replies.threadId, threadId))),
      ),
    );
  await notifyChanges(tx, [{ subjectId: dioramaId, topic: "comments" }]);
  return { outcome: "deleted" as const };
};

export const createPostgresCommentStore = (db: Database): CommentStore => ({
  getRefs: async (ids) => refsOf(db, ids),

  listForDiorama: async ({ dioramaId, principal }, { versionId, unresolvedOnly }) => {
    const conditions: (SQL | undefined)[] = [
      eq(comments.dioramaId, dioramaId),
      versionId === undefined ? undefined : eq(comments.versionId, versionId),
      unresolvedOnly
        ? sql`coalesce(${threads.resolvedAt}, ${comments.resolvedAt}) is null`
        : undefined,
    ];
    const rows = await selectComments(db, principal.orgId)
      .where(and(...conditions))
      .orderBy(asc(comments.createdAt), asc(comments.id));
    return rows.map(commentFromRow);
  },

  create: async (access, { versionId, threadId, agent, viaApp, body, anchor }, limit) =>
    db.transaction(async (tx) => {
      const { dioramaId, principal } = access;
      const { id: authorId } = principal;
      const [recent] = await tx
        .select({ count: count() })
        .from(comments)
        .where(and(eq(comments.authorId, authorId), gte(comments.createdAt, limit.since)));
      if ((recent?.count ?? 0) >= limit.count) return { outcome: "rate-limited" as const };
      const current = await recheckAccess(tx, access, "share");
      if (current.outcome !== "allowed") return current;
      if (threadId !== undefined && !(await lockThread(tx, { dioramaId, threadId }, "key share"))) {
        return notFound;
      }
      const seq = await nextSeq(tx, dioramaId);
      const [inserted] = await tx
        .insert(comments)
        .select(
          tx
            .select({
              dioramaId: dioramaVersions.dioramaId,
              versionId: dioramaVersions.id,
              threadId: valueFor(comments.threadId, threadId ?? null),
              authorId: valueFor(comments.authorId, authorId),
              agent: valueFor(comments.agent, agent?.name ?? null),
              agentGrantId: valueFor(comments.agentGrantId, agent?.grantId ?? null),
              viaApp: valueFor(comments.viaApp, viaApp ?? null),
              seq: valueFor(comments.seq, seq),
              body: valueFor(comments.body, body),
              anchor: valueFor(comments.anchor, anchor ?? null),
            })
            .from(dioramaVersions)
            .where(versionOf(dioramaId, versionId)),
        )
        .returning({ id: comments.id });
      if (inserted) await notifyChanges(tx, [{ subjectId: dioramaId, topic: "comments" }]);
      return inserted ? { outcome: "created" as const, id: inserted.id } : notFound;
    }),

  setResolved: async (access, threadId, resolved) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "share");
      if (current.outcome !== "allowed") return current;
      const refused = unresolvableThread(current, [threadId], await refsOf(tx, [threadId]));
      if (refused) return refused.reason === "started-by-someone-else" ? refused.refusal : notFound;
      const { dioramaId } = current;
      if (resolved) {
        await resolveThreads(tx, current, [threadId]);
        return { outcome: "changed" as const };
      }
      const [changed] = await tx
        .update(comments)
        .set({ resolvedAt: null, resolvedBy: null })
        .where(
          and(
            eq(comments.id, threadId),
            eq(comments.dioramaId, dioramaId),
            isNull(comments.threadId),
            isNotNull(comments.resolvedAt),
          ),
        )
        .returning({ id: comments.id });
      if (changed) await notifyChanges(tx, [{ subjectId: dioramaId, topic: "comments" }]);
      return { outcome: "changed" as const };
    }),

  delete: async (access, id) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "share");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      const [comment] = await refsOf(tx, [id]);
      return comment?.dioramaId === dioramaId ? deleteOwn(tx, comment, principal.id) : notFound;
    }),

  listIdsBy: async (authorId, limit) => {
    const rows = await db
      .select({ id: comments.id })
      .from(comments)
      .where(eq(comments.authorId, authorId))
      .limit(limit);
    return rows.map(({ id }) => id);
  },

  eraseForAccountDeletion: async (authorId, id) =>
    db.transaction(async (tx) => {
      const [comment] = await refsOf(tx, [id]);
      if (!comment) return;
      const diorama = await holdDioramaUntilTransactionEnds(tx, comment.dioramaId);
      if (diorama === "held") await deleteOwn(tx, comment, authorId);
    }),
});
