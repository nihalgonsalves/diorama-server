import { authorize, type DioramaAccess, notFound } from "@diorama-server/core/auth/authorization";
import { displayName } from "@diorama-server/core/auth/display-names";
import { createConcurrencyQueue } from "@diorama-server/core/concurrency";
import { dataQuotas, queryLimits } from "@diorama-server/core/data/data-quotas";
import { accessAllowsData } from "@diorama-server/core/data/data-rules";
import type { DataStore } from "@diorama-server/core/data/data-store";
import { decideWrite } from "@diorama-server/core/data/data-write-policy";
import type { ReadDocument, StoredDocument } from "@diorama-server/core/data/data-writes";
import {
  allPrivatePaths,
  type PrivateArea,
  privatePathsOf,
  withPeople,
} from "@diorama-server/core/data/private-areas";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import { collectionOf } from "@diorama-server/protocol/data";
import { and, count, eq, gt, gte, inArray, lt, lte, type SQL, sql } from "drizzle-orm";

import { holdDioramaUntilTransactionEnds, readDataRules, recheckAccess } from "./access.ts";
import { lockUntilTransactionEnds } from "./advisory-locks.ts";
import { notifyDataChange } from "./change-feed.ts";
import { ago, emailForOwnerOf } from "./columns.ts";
import { recordContributor } from "./contributors.ts";
import { documentColumns, selectQuery } from "./data-queries.ts";
import type { Database, Transaction } from "./database.ts";
import { clockTimestamp, excluded, sumOrZero } from "./expressions.ts";
import { dioramas, pageData, pageDataWrites, pageDocuments, users } from "./schema.ts";
import { isPersonal } from "./storage-reservations.ts";

const queryTimeout = Temporal.Duration.from({ seconds: 5 });
const maxQueries = 5;

const displayNamesOf = async (db: Database, userIds: string[]) => {
  const found = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds));
  return new Map(found.map(({ id, name }) => [id, displayName(name)]));
};

const withAuthorNames = async (
  db: Database,
  documents: StoredDocument[],
): Promise<ReadDocument[]> => {
  if (documents.length === 0) return [];
  const authorIds = new Set(
    documents.flatMap(({ createdBy, updatedBy }) => [createdBy, updatedBy]),
  );
  const names = await displayNamesOf(db, [...authorIds]);
  const author = (id: string) => ({ id, name: names.get(id) ?? null });
  return documents.map((document) => ({
    ...document,
    createdBy: author(document.createdBy),
    updatedBy: author(document.updatedBy),
  }));
};

const fitsOrgLimit = async (tx: Transaction, orgId: string, addedBytes: number) => {
  if (!(await isPersonal(tx, orgId))) return true;
  await lockUntilTransactionEnds(tx, "org-data", orgId);
  const [total] = await tx
    .select({ bytes: sumOrZero(pageData.bytes) })
    .from(dioramas)
    .innerJoin(pageData, eq(pageData.dioramaId, dioramas.id))
    .where(eq(dioramas.orgId, orgId));
  return (total?.bytes ?? 0) + addedBytes <= personalOrgLimits.maxDataBytes;
};

const readDocuments = async (tx: Transaction, dioramaId: string, paths: string[]) =>
  new Map(
    (
      await tx
        .select(documentColumns)
        .from(pageDocuments)
        .where(and(eq(pageDocuments.dioramaId, dioramaId), inArray(pageDocuments.path, paths)))
    ).map((document) => [document.path, document]),
  );

const documentUsage = { documents: count(), bytes: sumOrZero(pageDocuments.bytes) };

const usageOf = async (tx: Transaction, dioramaId: string, documents: SQL | undefined) => {
  const [usage] = await tx
    .select(documentUsage)
    .from(pageDocuments)
    .where(and(eq(pageDocuments.dioramaId, dioramaId), documents));
  return usage ?? { documents: 0, bytes: 0 };
};

const arePathsIn = ({ from, before }: { from: string; before: string }) =>
  and(gte(pageDocuments.path, from), lt(pageDocuments.path, before));

const listPrivateAreas = async (
  db: Database,
  { dioramaId, orgId }: { dioramaId: string; orgId: string },
): Promise<PrivateArea[]> => {
  const areas = await db
    .select({ userId: pageDocuments.updatedBy, ...documentUsage })
    .from(pageDocuments)
    .where(and(eq(pageDocuments.dioramaId, dioramaId), arePathsIn(allPrivatePaths)))
    .groupBy(pageDocuments.updatedBy);
  const people = await db
    .select({ id: users.id, name: users.name, email: emailForOwnerOf({ id: dioramaId, orgId }) })
    .from(users)
    .where(
      inArray(
        users.id,
        areas.map(({ userId }) => userId),
      ),
    );
  return withPeople(areas, people);
};

/** Locks the rows in the order of `dioramaIds`. Sort the ids to prevent deadlocks. */
export const lockPageDataOfEach = async (tx: Transaction, dioramaIds: readonly string[]) =>
  tx
    .insert(pageData)
    .values(dioramaIds.map((dioramaId) => ({ dioramaId })))
    .onConflictDoUpdate({ target: pageData.dioramaId, set: { seq: sql`${pageData.seq}` } })
    .returning({
      seq: pageData.seq,
      documents: pageData.documents,
      bytes: pageData.bytes,
      lockedAt: clockTimestamp,
    });

/** Writes to a diorama's data apply one at a time, each numbered after the last. */
export const lockPageData = async (tx: Transaction, dioramaId: string) => {
  const [state] = await lockPageDataOfEach(tx, [dioramaId]);
  if (!state) throw new Error(`No page data row for ${dioramaId}`);
  return state;
};

const deletePrivateDocuments = async (tx: Transaction, dioramaId: string, userId: string) => {
  const state = await lockPageData(tx, dioramaId);
  const area = arePathsIn(privatePathsOf(userId));
  const cleared = await usageOf(tx, dioramaId, area);
  if (cleared.documents === 0) return;
  await tx.delete(pageDocuments).where(and(eq(pageDocuments.dioramaId, dioramaId), area));
  const seq = state.seq + 1;
  await tx
    .update(pageData)
    .set({
      seq,
      documents: state.documents - cleared.documents,
      bytes: state.bytes - cleared.bytes,
    })
    .where(eq(pageData.dioramaId, dioramaId));
  await notifyDataChange(tx, dioramaId, { seq, paths: null });
};

const clearPrivateArea = async (
  db: Database,
  access: DioramaAccess<"manage_page_data">,
  userId: string,
) =>
  db.transaction(async (tx) => {
    const current = await recheckAccess(tx, access, "share");
    if (current.outcome !== "allowed") return current;
    await deletePrivateDocuments(tx, current.dioramaId, userId);
    return { outcome: "cleared" as const };
  });

const erasePrivateAreaForAccountDeletion = async (
  db: Database,
  dioramaId: string,
  userId: string,
) =>
  db.transaction(async (tx) => {
    const diorama = await holdDioramaUntilTransactionEnds(tx, dioramaId);
    if (diorama === "held") await deletePrivateDocuments(tx, dioramaId, userId);
  });

export const createPostgresDataStore = (db: Database): DataStore => {
  const allQueries = createConcurrencyQueue(maxQueries);
  const queriesPerPerson = createConcurrencyQueue(queryLimits.perPerson);
  return {
    readerName: async ({ principal }) => {
      const names = await displayNamesOf(db, [principal.id]);
      return names.get(principal.id) ?? null;
    },

    get: async (access, path) => {
      if (!accessAllowsData(access, "read", path)) return { outcome: "forbidden" };
      // One statement, so that the change number and the document come from one snapshot.
      const [row] = await db
        .select({ seq: pageData.seq, document: documentColumns })
        .from(pageData)
        .leftJoin(
          pageDocuments,
          and(eq(pageDocuments.dioramaId, pageData.dioramaId), eq(pageDocuments.path, path)),
        )
        .where(eq(pageData.dioramaId, access.dioramaId));
      const [document] = await withAuthorNames(db, row?.document ? [row.document] : []);
      return { outcome: "read", seq: row?.seq ?? 0, document: document ?? null };
    },

    query: async (access, query, { maxBytes = queryLimits.maxBytes, signal } = {}) => {
      if (!accessAllowsData(access, "read", query.collection)) return { outcome: "forbidden" };
      const { dioramaId, principal } = access;
      const runQuery = async () =>
        db.transaction(async (tx) => {
          // The wait for a turn can outlast the access.
          const current = authorize(
            principal,
            "read",
            await readDataRules(tx, dioramaId, principal),
          );
          if (
            current.outcome !== "allowed" ||
            !accessAllowsData(current, "read", query.collection)
          ) {
            return { outcome: "forbidden" as const };
          }
          await tx.execute(
            sql`select set_config('statement_timeout', ${String(queryTimeout.total("milliseconds"))}, true)`,
          );
          return {
            outcome: "read" as const,
            ...(await selectQuery(tx, dioramaId, query, maxBytes)),
          };
        });
      const read = await queriesPerPerson.run(
        principal.id,
        async () => allQueries.run("all", runQuery, signal),
        signal,
      );
      return read.outcome === "read"
        ? { ...read, documents: await withAuthorNames(db, read.documents) }
        : read;
    },

    write: async (access, batch) => {
      const { dioramaId, diorama, principal } = access;
      // Refused before taking the diorama's lock; `decideWrite` checks again.
      const refused = batch.writes.find(({ path }) => !accessAllowsData(access, "write", path));
      if (refused) return { outcome: "forbidden", path: refused.path };
      const authorId = principal.id;
      return db.transaction(async (tx): ReturnType<DataStore["write"]> => {
        const state = await lockPageData(tx, dioramaId);

        // The wait for the lock can outlast the access.
        const current = authorize(principal, "read", await readDataRules(tx, dioramaId, principal));
        if (current.outcome !== "allowed") return notFound;

        const [recentWrites = { all: 0, author: 0 }] = await tx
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

        const decision = decideWrite(current, batch, {
          recentWrites,
          current: await readDocuments(
            tx,
            dioramaId,
            batch.writes.map(({ path }) => path),
          ),
          usage: { documents: state.documents, bytes: state.bytes },
          lastWrittenByAuthor: await usageOf(tx, dioramaId, eq(pageDocuments.updatedBy, authorId)),
          version: state.seq + 1,
          at: state.lockedAt,
        });
        if (decision.outcome !== "apply") return decision;

        const { version, changes, usage } = decision;
        const addedBytes = usage.bytes - state.bytes;
        if (addedBytes > 0 && !(await fitsOrgLimit(tx, diorama.orgId, addedBytes))) {
          return { outcome: "quota-exceeded" };
        }
        await recordContributor(tx, { dioramaId, userId: authorId, kind: "data" });
        const kept = changes.flatMap(({ document }) => (document ? [document] : []));
        const deleted = changes.flatMap(({ path, document }) => (document ? [] : [path]));
        if (kept.length > 0) {
          await tx
            .insert(pageDocuments)
            .values(
              kept.map((document) => ({
                dioramaId,
                path: document.path,
                collection: collectionOf(document.path),
                data: document.data,
                version: document.version,
                bytes: document.bytes,
                createdBy: document.createdBy,
                updatedBy: document.updatedBy,
                createdAt: document.createdAt,
                updatedAt: document.updatedAt,
              })),
            )
            .onConflictDoUpdate({
              target: [pageDocuments.dioramaId, pageDocuments.path],
              set: {
                data: excluded(pageDocuments.data),
                version: excluded(pageDocuments.version),
                bytes: excluded(pageDocuments.bytes),
                updatedBy: excluded(pageDocuments.updatedBy),
                updatedAt: excluded(pageDocuments.updatedAt),
              },
            });
        }
        if (deleted.length > 0) {
          await tx
            .delete(pageDocuments)
            .where(
              and(eq(pageDocuments.dioramaId, dioramaId), inArray(pageDocuments.path, deleted)),
            );
        }
        await tx
          .update(pageData)
          .set({ seq: version, ...usage })
          .where(eq(pageData.dioramaId, dioramaId));
        await tx
          .insert(pageDataWrites)
          .values({ dioramaId, seq: version, authorId, writes: batch.writes.length });
        await tx
          .delete(pageDataWrites)
          .where(
            and(
              eq(pageDataWrites.dioramaId, dioramaId),
              lte(pageDataWrites.at, ago(dataQuotas.writes.per)),
            ),
          );
        await notifyDataChange(tx, dioramaId, {
          seq: version,
          paths: changes.map(({ path }) => path),
        });
        return { outcome: "written", version };
      });
    },

    listPrivateAreas: async ({ dioramaId, diorama }) =>
      listPrivateAreas(db, { dioramaId, orgId: diorama.orgId }),

    clearPrivateArea: async (access, userId) => clearPrivateArea(db, access, userId),
    erasePrivateAreaForAccountDeletion: async (dioramaId, userId) =>
      erasePrivateAreaForAccountDeletion(db, dioramaId, userId),
  };
};
