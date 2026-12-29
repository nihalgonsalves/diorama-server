import { dataQuotas, type DataUsage } from "@diorama-server/core/data/data-quotas";
import type { StoredDocument } from "@diorama-server/core/data/data-writes";
import { allPrivatePaths, privatePathsOf } from "@diorama-server/core/data/private-areas";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import { collectionOf } from "@diorama-server/protocol/data";
import { and, count, eq, gt, gte, lt, lte, not, or, type SQL, sql } from "drizzle-orm";

import { ago } from "./columns.ts";
import { documentColumns } from "./data-queries.ts";
import type { Database } from "./database.ts";
import { existsIn, isAmong, sumOrZero } from "./expressions.ts";
import { dioramas, orgs, pageData, pageDataWrites, pageDocuments } from "./schema.ts";

export const orgDataBytes = (orgId: string, condition?: SQL) =>
  sql`(select coalesce(sum(${pageData.bytes}), 0) from ${dioramas} inner join ${pageData} on ${pageData.dioramaId} = ${dioramas.id} where ${and(eq(dioramas.orgId, orgId), condition)})`;

/** One statement, so that the change number and the document come from one snapshot. */
export const readDocument = async (db: Database, dioramaId: string, path: string) => {
  const [row] = await db
    .select({ seq: pageData.seq, document: documentColumns })
    .from(pageData)
    .leftJoin(
      pageDocuments,
      and(eq(pageDocuments.dioramaId, pageData.dioramaId), eq(pageDocuments.path, path)),
    )
    .where(eq(pageData.dioramaId, dioramaId));
  return { seq: row?.seq ?? 0, document: row?.document ?? null };
};

export const readDocuments = async (db: Database, dioramaId: string, paths: string[]) => {
  const documents = await db
    .select(documentColumns)
    .from(pageDocuments)
    .where(and(eq(pageDocuments.dioramaId, dioramaId), isAmong(pageDocuments.path, paths)));
  return new Map(documents.map((document) => [document.path, document]));
};

export const readUsage = async (db: Database, dioramaId: string) => {
  const [usage] = await db
    .select({ seq: pageData.seq, documents: pageData.documents, bytes: pageData.bytes })
    .from(pageData)
    .where(eq(pageData.dioramaId, dioramaId));
  return usage ?? { seq: 0, documents: 0, bytes: 0 };
};

const documentUsage = { documents: count(), bytes: sumOrZero(pageDocuments.bytes) };

const usageOf = async (db: Database, documents: SQL | undefined): Promise<DataUsage> => {
  const [usage] = await db.select(documentUsage).from(pageDocuments).where(documents);
  return usage ?? { documents: 0, bytes: 0 };
};

export const readAuthorUsage = async (db: Database, dioramaId: string, authorId: string) =>
  usageOf(db, and(eq(pageDocuments.dioramaId, dioramaId), eq(pageDocuments.updatedBy, authorId)));

const isPathIn = (dioramaId: string, { from, before }: { from: string; before: string }) =>
  and(
    eq(pageDocuments.dioramaId, dioramaId),
    gte(pageDocuments.path, from),
    lt(pageDocuments.path, before),
  );

export const readPrivateUsage = async (db: Database, dioramaId: string) =>
  db
    .select({ userId: pageDocuments.updatedBy, ...documentUsage })
    .from(pageDocuments)
    .where(isPathIn(dioramaId, allPrivatePaths))
    .groupBy(pageDocuments.updatedBy);

export const isAtSeq = (dioramaId: string, seq: number) =>
  sql`coalesce((select ${pageData.seq} from ${pageData} where ${pageData.dioramaId} = ${dioramaId}), 0) = ${seq}`;

export const readRecentWrites = async (db: Database, dioramaId: string, authorId: string) => {
  const [recent] = await db
    .select({
      all: sumOrZero(pageDataWrites.writes),
      author: sumOrZero(pageDataWrites.writes, eq(pageDataWrites.authorId, authorId)),
    })
    .from(pageDataWrites)
    .where(
      and(
        eq(pageDataWrites.dioramaId, dioramaId),
        gt(pageDataWrites.at, ago(dataQuotas.writes.per)),
      ),
    );
  return recent ?? { all: 0, author: 0 };
};

export const upsertUsage = (db: Database, dioramaId: string, usage: DataUsage & { seq?: number }) =>
  db
    .insert(pageData)
    .values({ dioramaId, ...usage })
    .onConflictDoUpdate({ target: pageData.dioramaId, set: usage });

export const preparePrivateAreaClear = async (db: Database, dioramaId: string, userId: string) => {
  const area = isPathIn(dioramaId, privatePathsOf(userId));
  const { seq, documents, bytes } = await readUsage(db, dioramaId);
  const cleared = await usageOf(db, area);
  if (cleared.documents === 0) return { type: "empty" as const };
  const usage = { documents: documents - cleared.documents, bytes: bytes - cleared.bytes };
  return {
    type: "clear" as const,
    expectedSeq: seq,
    statements: [
      upsertUsage(db, dioramaId, { seq: seq + 1, ...usage }),
      db.delete(pageDocuments).where(area),
    ] as const,
  };
};

export const deleteOldWrites = (db: Database, dioramaId: string) =>
  db
    .delete(pageDataWrites)
    .where(
      and(
        eq(pageDataWrites.dioramaId, dioramaId),
        lte(pageDataWrites.at, ago(dataQuotas.writes.per)),
      ),
    );

export const upsertDocument = (
  db: Database,
  dioramaId: string,
  { path, ...document }: StoredDocument,
) =>
  db
    .insert(pageDocuments)
    .values({ dioramaId, path, collection: collectionOf(path), ...document })
    .onConflictDoUpdate({
      target: [pageDocuments.dioramaId, pageDocuments.path],
      set: document,
    });

export const fitsPersonalLimit = (orgId: string, bytes: SQL) =>
  or(
    not(existsIn(orgs, and(eq(orgs.id, orgId), eq(orgs.kind, "personal")))),
    lte(sql`${bytes}`, personalOrgLimits.maxDataBytes),
  );
