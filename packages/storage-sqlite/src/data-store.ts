import { authorize, notFound } from "@diorama-server/core/auth/authorization";
import { displayName } from "@diorama-server/core/auth/display-names";
import { createConcurrencyQueue } from "@diorama-server/core/concurrency";
import { dataQuotas } from "@diorama-server/core/data/data-quotas";
import { accessAllowsData, dataRulesSchema } from "@diorama-server/core/data/data-rules";
import type { DataStore } from "@diorama-server/core/data/data-store";
import { decideWrite } from "@diorama-server/core/data/data-write-policy";
import type { ReadDocument, StoredDocument } from "@diorama-server/core/data/data-writes";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import { collectionOf } from "@diorama-server/protocol/data";
import { and, eq, gt, lte, not, or, sql } from "drizzle-orm";

import { readAccessFacts, readDataRules } from "./access.ts";
import { recordChange } from "./changes.ts";
import { ago } from "./columns.ts";
import { recordContributor } from "./contributors.ts";
import { documentColumns, maxQueries, selectQuery } from "./data-queries.ts";
import { commitIf, type Database, type Queries, readNow, retryWhileStale } from "./database.ts";
import { existsIn, isAmong, isTrue, oneRow, sumOrZero } from "./expressions.ts";
import {
  dioramas,
  dioramaVersions,
  liveDioramas,
  orgs,
  pageData,
  pageDataWrites,
  pageDocuments,
  users,
} from "./schema.ts";

const maxQueriesPerPerson = 2;
const maxQueryBytes = 4 * 1024 * 1024;

const displayNamesOf = async (db: Database, userIds: string[]) => {
  const found = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(isAmong(users.id, userIds));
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

const fitsOrgLimit = (orgId: string, addedBytes: number) => {
  if (addedBytes <= 0) return undefined;
  const isPersonal = existsIn(orgs, and(eq(orgs.id, orgId), eq(orgs.kind, "personal")));
  const bytes = sql`(select coalesce(sum(${pageData.bytes}), 0) from ${dioramas} inner join ${pageData} on ${pageData.dioramaId} = ${dioramas.id} where ${dioramas.orgId} = ${orgId})`;
  return or(not(isPersonal), lte(sql`${bytes} + ${addedBytes}`, personalOrgLimits.maxDataBytes));
};

const readDocuments = async (db: Database, dioramaId: string, paths: string[]) => {
  const documents = await db
    .select(documentColumns)
    .from(pageDocuments)
    .where(and(eq(pageDocuments.dioramaId, dioramaId), isAmong(pageDocuments.path, paths)));
  return new Map(documents.map((document) => [document.path, document]));
};

export const createSqliteDataStore = (db: Database, queries: Queries): DataStore => {
  const allQueries = createConcurrencyQueue(maxQueries);
  const queriesPerPerson = createConcurrencyQueue(maxQueriesPerPerson);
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

    query: async (access, query, { maxBytes = maxQueryBytes, signal } = {}) => {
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
          const [facts, [{ seq, ...usage } = { seq: 0, documents: 0, bytes: 0 }]] =
            await Promise.all([
              readAccessFacts(db, access, liveDioramas),
              db
                .select({ seq: pageData.seq, documents: pageData.documents, bytes: pageData.bytes })
                .from(pageData)
                .where(eq(pageData.dioramaId, dioramaId)),
            ]);
          // Read these after `seq`, so that the commit refuses them if a write changes them.
          const [[version], [recentWrites = { all: 0, author: 0 }], documents, at] =
            await Promise.all([
              db
                .select({ id: dioramaVersions.id, dataRules: dioramaVersions.dataRules })
                .from(liveDioramas)
                .innerJoin(dioramaVersions, eq(dioramaVersions.id, liveDioramas.currentVersionId))
                .where(eq(liveDioramas.id, dioramaId)),
              db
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
                ),
              readDocuments(
                db,
                dioramaId,
                batch.writes.map(({ path }) => path),
              ),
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
              sql`coalesce((select ${pageData.seq} from ${pageData} where ${pageData.dioramaId} = ${dioramaId}), 0) = ${seq}`,
            ),
            db
              .insert(pageData)
              .values({ dioramaId, seq: nextSeq, ...nextUsage })
              .onConflictDoUpdate({
                target: pageData.dioramaId,
                set: { seq: nextSeq, ...nextUsage },
              }),
            recordContributor(db, { dioramaId, userId: authorId, kind: "data" }),
            db
              .insert(pageDataWrites)
              .values({ dioramaId, seq: nextSeq, authorId, writes: batch.writes.length }),
            db
              .delete(pageDataWrites)
              .where(
                and(
                  eq(pageDataWrites.dioramaId, dioramaId),
                  lte(pageDataWrites.at, ago(dataQuotas.writes.per)),
                ),
              ),
            db
              .delete(pageDocuments)
              .where(
                and(eq(pageDocuments.dioramaId, dioramaId), isAmong(pageDocuments.path, deleted)),
              ),
            recordChange(db, {
              dioramaId,
              topic: "data",
              change: { seq: nextSeq, paths: changes.map(({ path }) => path) },
            }),
            // Do not combine these into one JSON value: D1 limits a value to 2 MB.
            ...kept.map(({ path, ...document }) =>
              db
                .insert(pageDocuments)
                .values({ dioramaId, path, collection: collectionOf(path), ...document })
                .onConflictDoUpdate({
                  target: [pageDocuments.dioramaId, pageDocuments.path],
                  set: document,
                }),
            ),
          );
          return written.type === "refused" ? "stale" : { outcome: "written", version: nextSeq };
        },
      );
    },
  };
};
