import { authorize, notFound } from "@diorama-server/core/auth/authorization";
import { createConcurrencyQueue } from "@diorama-server/core/concurrency";
import { queryLimits } from "@diorama-server/core/data/data-quotas";
import { accessAllowsData, dataRulesSchema } from "@diorama-server/core/data/data-rules";
import type { DataStore } from "@diorama-server/core/data/data-store";
import { decideWrite } from "@diorama-server/core/data/data-write-policy";
import { and, eq, type SQL, sql } from "drizzle-orm";

import { readAccessFacts, readDataRules, recheckAccess } from "./access.ts";
import { displayNamesOf, namePrivateAreas, withAuthorNames } from "./author-names.ts";
import { recordChange } from "./changes.ts";
import { recordContributor } from "./contributors.ts";
import { maxQueries, selectQuery } from "./data-queries.ts";
import {
  deleteOldWrites,
  fitsPersonalLimit,
  isAtSeq,
  orgDataBytes,
  preparePrivateAreaClear,
  readAuthorUsage,
  readDocument,
  readDocuments,
  readPrivateUsage,
  readRecentWrites,
  readUsage,
  upsertDocument,
  upsertUsage,
} from "./data-rows.ts";
import { commitIf, type Database, type Queries, readNow, retryWhileStale } from "./database.ts";
import { existsIn, isAmong, isTrue, oneRow } from "./expressions.ts";
import { dioramaVersions, liveDioramas, pageDataWrites, pageDocuments } from "./schema.ts";

const fitsOrgLimit = (orgId: string, addedBytes: number) => {
  if (addedBytes <= 0) return undefined;
  return fitsPersonalLimit(orgId, sql`${orgDataBytes(orgId)} + ${addedBytes}`);
};

const clearAtSeq = async (
  db: Database,
  dioramaId: string,
  userId: string,
  isStillAllowed?: SQL,
) => {
  const clear = await preparePrivateAreaClear(db, dioramaId, userId);
  if (clear.type === "empty") return { outcome: "cleared" as const };
  const { expectedSeq, statements } = clear;
  const committed = await commitIf(
    db,
    and(isStillAllowed, isAtSeq(dioramaId, expectedSeq)),
    ...statements,
    recordChange(db, {
      subjectId: dioramaId,
      topic: "data",
      change: { seq: expectedSeq + 1, paths: null },
    }),
  );
  return committed.type === "refused" ? ("stale" as const) : { outcome: "cleared" as const };
};

export const createSqliteDataStore = (db: Database, queries: Queries): DataStore => {
  const allQueries = createConcurrencyQueue(maxQueries);
  const queriesPerPerson = createConcurrencyQueue(queryLimits.perPerson);
  return {
    readerName: async ({ principal }) => {
      const names = await displayNamesOf(db, [principal.id]);
      return names.get(principal.id) ?? null;
    },

    get: async (access, path) => {
      if (!accessAllowsData(access, "read", path)) return { outcome: "forbidden" };
      const { seq, document } = await readDocument(db, access.dioramaId, path);
      const [named] = await withAuthorNames(db, document ? [document] : []);
      return { outcome: "read", seq, document: named ?? null };
    },

    query: async (access, query, { maxBytes = queryLimits.maxBytes, signal } = {}) => {
      if (!accessAllowsData(access, "read", query.collection)) return { outcome: "forbidden" };
      const { dioramaId, principal } = access;
      const runQuery = async () => {
        // The wait for a turn can outlast the access.
        const current = authorize(principal, "read", await readDataRules(db, dioramaId, principal));
        if (current.outcome !== "allowed" || !accessAllowsData(current, "read", query.collection)) {
          return { outcome: "forbidden" as const };
        }
        return {
          outcome: "read" as const,
          ...(await selectQuery(queries, dioramaId, query, maxBytes)),
        };
      };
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
      const authorId = principal.id;
      const refused = batch.writes.find(({ path }) => !accessAllowsData(access, "write", path));
      if (refused) return { outcome: "forbidden", path: refused.path };
      return retryWhileStale(
        async (): Promise<Awaited<ReturnType<DataStore["write"]>> | "stale"> => {
          const [facts, { seq, ...usage }] = await Promise.all([
            readAccessFacts(db, access, liveDioramas),
            readUsage(db, dioramaId),
          ]);
          // Read these after `seq`, so that the commit refuses them if a write changes them.
          const [[version], recentWrites, documents, lastWrittenByAuthor, at] = await Promise.all([
            db
              .select({ id: dioramaVersions.id, dataRules: dioramaVersions.dataRules })
              .from(liveDioramas)
              .innerJoin(dioramaVersions, eq(dioramaVersions.id, liveDioramas.currentVersionId))
              .where(eq(liveDioramas.id, dioramaId)),
            readRecentWrites(db, dioramaId, authorId),
            readDocuments(
              db,
              dioramaId,
              batch.writes.map(({ path }) => path),
            ),
            readAuthorUsage(db, dioramaId, authorId),
            readNow(db),
          ]);
          if (!facts || !version) return notFound;
          const current = authorize(principal, "read", {
            ...facts.diorama,
            dataRules: dataRulesSchema.parse(version.dataRules),
          });
          if (current.outcome !== "allowed") return notFound;

          const decision = decideWrite(current, batch, {
            recentWrites,
            current: documents,
            usage,
            lastWrittenByAuthor,
            version: seq + 1,
            at,
          });
          if (decision.outcome !== "apply") return decision;

          const { version: nextSeq, changes, usage: nextUsage } = decision;
          const fitsLimit = fitsOrgLimit(diorama.orgId, nextUsage.bytes - usage.bytes);
          if (fitsLimit) {
            const [limit] = await db.select({ fits: isTrue(fitsLimit) }).from(oneRow);
            if (!limit?.fits) return { outcome: "quota-exceeded" };
          }
          const kept = changes.flatMap(({ document }) => (document ? [document] : []));
          const deleted = changes.flatMap(({ path, document }) => (document ? [] : [path]));
          const written = await commitIf(
            db,
            and(
              facts.isUnchanged,
              fitsLimit,
              existsIn(
                liveDioramas,
                and(eq(liveDioramas.id, dioramaId), eq(liveDioramas.currentVersionId, version.id)),
              ),
              isAtSeq(dioramaId, seq),
            ),
            upsertUsage(db, dioramaId, { seq: nextSeq, ...nextUsage }),
            recordContributor(db, { dioramaId, userId: authorId, kind: "data" }),
            db
              .insert(pageDataWrites)
              .values({ dioramaId, seq: nextSeq, authorId, writes: batch.writes.length }),
            deleteOldWrites(db, dioramaId),
            db
              .delete(pageDocuments)
              .where(
                and(eq(pageDocuments.dioramaId, dioramaId), isAmong(pageDocuments.path, deleted)),
              ),
            recordChange(db, {
              subjectId: dioramaId,
              topic: "data",
              change: { seq: nextSeq, paths: changes.map(({ path }) => path) },
            }),
            // Do not combine these into one JSON value: D1 limits a value to 2 MB.
            ...kept.map((document) => upsertDocument(db, dioramaId, document)),
          );
          return written.type === "refused" ? "stale" : { outcome: "written", version: nextSeq };
        },
      );
    },

    listPrivateAreas: async ({ dioramaId, diorama }) =>
      namePrivateAreas(db, diorama, await readPrivateUsage(db, dioramaId)),

    clearPrivateArea: async (access, userId) =>
      retryWhileStale(async () => {
        const { dioramaId } = access;
        const { current, isUnchanged } = await recheckAccess(db, access);
        if (current.outcome !== "allowed") return current;
        return clearAtSeq(db, dioramaId, userId, isUnchanged);
      }),

    erasePrivateAreaForAccountDeletion: async (dioramaId, userId) => {
      await retryWhileStale(async () => clearAtSeq(db, dioramaId, userId));
    },
  };
};
