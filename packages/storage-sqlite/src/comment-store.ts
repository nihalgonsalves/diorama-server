import { randomUUIDv7 } from "node:crypto";

import { type DioramaAccess, notFound } from "@diorama-server/core/auth/authorization";
import type {
  CommentRef,
  CommentStore,
  StoredComment,
} from "@diorama-server/core/comments/comment-store";
import { unresolvableThread } from "@diorama-server/core/comments/resolvable-threads";
import { anchorSchema } from "@diorama-server/protocol/anchors";
import { and, asc, count, eq, gte, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { recheckAccess } from "./access.ts";
import { recordChange } from "./changes.ts";
import { emailWithin, versionOf } from "./columns.ts";
import { commitIf, type Database, retryWhileStale } from "./database.ts";
import { existsIn, isAmong, isTrue, now, oneRow } from "./expressions.ts";
import { commentFeeds, comments, dioramaVersions, users } from "./schema.ts";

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

export const resolveThreads = (
  db: Database,
  { dioramaId, principal }: DioramaAccess<"resolve_comment">,
  ids: string[],
) => {
  const isUnresolved = and(
    isAmong(comments.id, ids),
    eq(comments.dioramaId, dioramaId),
    isNull(comments.threadId),
    isNull(comments.resolvedAt),
  );
  return [
    recordChange(
      db,
      { dioramaId, topic: "comments", change: {} },
      existsIn(comments, isUnresolved),
    ),
    db.update(comments).set({ resolvedAt: now, resolvedBy: principal.id }).where(isUnresolved),
  ] as const;
};

const reopenThread = (db: Database, dioramaId: string, id: string) => {
  const isResolved = and(
    eq(comments.id, id),
    eq(comments.dioramaId, dioramaId),
    isNull(comments.threadId),
    isNotNull(comments.resolvedAt),
  );
  return [
    recordChange(db, { dioramaId, topic: "comments", change: {} }, existsIn(comments, isResolved)),
    db.update(comments).set({ resolvedAt: null, resolvedBy: null }).where(isResolved),
  ] as const;
};

const refsOf = async (db: Database, ids: readonly string[]): Promise<CommentRef[]> => {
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
    .where(isAmong(comments.id, ids));
  return rows.map(({ threadId, ...row }) =>
    Object.assign(row, { threadId: threadId ?? undefined }),
  );
};

export const createSqliteCommentStore = (db: Database): CommentStore => ({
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
      .orderBy(asc(comments.seq));
    return rows.map(commentFromRow);
  },

  create: async (access, { versionId, threadId, agent, viaApp, body, anchor }, limit) =>
    retryWhileStale(async () => {
      const { dioramaId, principal } = access;
      const { id: authorId } = principal;
      const isThread =
        threadId === undefined
          ? undefined
          : existsIn(
              comments,
              and(
                eq(comments.id, threadId),
                eq(comments.dioramaId, dioramaId),
                isNull(comments.threadId),
              ),
            );
      const recent = db
        .select({ count: count() })
        .from(comments)
        .where(and(eq(comments.authorId, authorId), gte(comments.createdAt, limit.since)));
      const isWithinLimit = sql`(${recent}) < ${limit.count}`;
      const isVersion = existsIn(dioramaVersions, versionOf(dioramaId, versionId));
      const [{ current, isUnchanged }, [found]] = await Promise.all([
        recheckAccess(db, access),
        db
          .select({
            isWithinLimit: isTrue(isWithinLimit),
            canComment: isTrue(and(isVersion, isThread)),
          })
          .from(oneRow),
      ]);
      if (found?.isWithinLimit !== true) return { outcome: "rate-limited" as const };
      if (current.outcome !== "allowed") return current;
      if (!found.canComment) return notFound;

      const id = randomUUIDv7();
      const created = await commitIf(
        db,
        and(isUnchanged, isThread, isWithinLimit),
        db
          .insert(commentFeeds)
          .values({ dioramaId, seq: 1 })
          .onConflictDoUpdate({
            target: commentFeeds.dioramaId,
            set: { seq: sql`${commentFeeds.seq} + 1` },
          }),
        db.insert(comments).values({
          id,
          dioramaId,
          versionId,
          threadId,
          authorId,
          agent: agent?.name,
          agentGrantId: agent?.grantId,
          viaApp,
          seq: sql`(select ${commentFeeds.seq} from ${commentFeeds} where ${commentFeeds.dioramaId} = ${dioramaId})`,
          body,
          anchor,
        }),
        recordChange(db, { dioramaId, topic: "comments", change: {} }),
      );
      return created.type === "refused" ? "stale" : { outcome: "created" as const, id };
    }),

  setResolved: async (access, threadId, resolved) =>
    retryWhileStale(async () => {
      const [{ current, isUnchanged }, refs] = await Promise.all([
        recheckAccess(db, access),
        refsOf(db, [threadId]),
      ]);
      if (current.outcome !== "allowed") return current;
      const refused = unresolvableThread(current, [threadId], refs);
      if (refused) return refused.reason === "started-by-someone-else" ? refused.refusal : notFound;
      const { dioramaId } = current;
      const changed = await commitIf(
        db,
        isUnchanged,
        ...(resolved
          ? resolveThreads(db, current, [threadId])
          : reopenThread(db, dioramaId, threadId)),
      );
      return changed.type === "refused" ? "stale" : { outcome: "changed" as const };
    }),

  delete: async (access, id) =>
    retryWhileStale(async () => {
      const { current, isUnchanged } = await recheckAccess(db, access);
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      const isOwnComment = and(
        eq(comments.id, id),
        eq(comments.dioramaId, dioramaId),
        eq(comments.authorId, principal.id),
      );
      const committed = await commitIf(
        db,
        isUnchanged,
        recordChange(
          db,
          { dioramaId, topic: "comments", change: {} },
          existsIn(comments, isOwnComment),
        ),
        db.delete(comments).where(isOwnComment).returning({ id: comments.id }),
      );
      if (committed.type === "refused") return "stale";
      const [, deleted] = committed.results;
      return deleted.length > 0 ? { outcome: "deleted" as const } : notFound;
    }),
});
