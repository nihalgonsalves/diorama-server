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
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { recheckAccess } from "./access.ts";
import { notifyChange } from "./change-feed.ts";
import { emailWithin, versionOf } from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { now, valueFor } from "./expressions.ts";
import { dioramaVersions, commentFeeds, comments, users } from "./schema.ts";

const threads = alias(comments, "threads");

const selectComments = (db: Database, viewerOrgId: string) =>
  db
    .select({
      id: comments.id,
      dioramaId: comments.dioramaId,
      versionId: comments.versionId,
      versionNumber: dioramaVersions.number,
      threadId: comments.threadId,
      authorId: users.id,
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
    .innerJoin(users, eq(users.id, comments.authorId))
    .innerJoin(dioramaVersions, eq(dioramaVersions.id, comments.versionId))
    .leftJoin(threads, eq(threads.id, comments.threadId));

type Row = Awaited<ReturnType<ReturnType<typeof selectComments>["execute"]>>[number];

/** Anchors came from pages; one that no longer parses is dropped rather than trusted. */
const commentFromRow = (row: Row): StoredComment => {
  const anchor = row.anchor === null ? undefined : anchorSchema.safeParse(row.anchor);
  return {
    id: row.id,
    dioramaId: row.dioramaId,
    versionId: row.versionId,
    versionNumber: row.versionNumber,
    threadId: row.threadId ?? undefined,
    author: {
      id: row.authorId,
      name: row.authorName ?? undefined,
      email: row.authorEmail ?? undefined,
    },
    agent: row.agent ?? undefined,
    viaApp: row.viaApp ?? undefined,
    body: row.body,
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
  if (changed.length > 0) await notifyChange(tx, dioramaId, "comments", {});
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
  return rows.map(({ threadId, ...row }) =>
    Object.assign(row, { threadId: threadId ?? undefined }),
  );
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
            .where(
              and(
                versionOf(dioramaId, versionId),
                threadId === undefined
                  ? undefined
                  : exists(
                      tx
                        .select({ id: threads.id })
                        .from(threads)
                        .where(
                          and(
                            eq(threads.id, threadId),
                            eq(threads.dioramaId, dioramaId),
                            isNull(threads.threadId),
                          ),
                        ),
                    ),
              ),
            ),
        )
        .returning({ id: comments.id });
      if (inserted) await notifyChange(tx, dioramaId, "comments", {});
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
      if (changed) await notifyChange(tx, dioramaId, "comments", {});
      return { outcome: "changed" as const };
    }),

  delete: async (access, id) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "share");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      const [deleted] = await tx
        .delete(comments)
        .where(
          and(
            eq(comments.id, id),
            eq(comments.dioramaId, dioramaId),
            eq(comments.authorId, principal.id),
          ),
        )
        .returning({ id: comments.id });
      if (deleted) await notifyChange(tx, dioramaId, "comments", {});
      return deleted ? { outcome: "deleted" as const } : notFound;
    }),
});
