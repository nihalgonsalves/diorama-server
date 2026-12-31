import type { WriteBatch } from "@diorama-server/protocol/data";

import { pageRoleOf } from "../auth/roles.ts";

import { type DataUsage, dataQuotas, exceedsQuota } from "./data-quotas.ts";
import { accessAllowsData, type DataAccess } from "./data-rules.ts";
import type { DataWriteResult } from "./data-store.ts";
import { applyWrites, type DocumentChange, type StoredDocument } from "./data-writes.ts";

export type WriteState = {
  recentWrites: { all: number; author: number };
  current: ReadonlyMap<string, StoredDocument>;
  usage: DataUsage;
  lastWrittenByAuthor: DataUsage;
  version: number;
  at: Temporal.Instant;
};

export type WriteDecision =
  | { outcome: "apply"; version: number; changes: DocumentChange[]; usage: DataUsage }
  | Exclude<DataWriteResult, { outcome: "written" }>;

const usageAfter = (
  before: DataUsage,
  changes: readonly DocumentChange[],
  current: ReadonlyMap<string, StoredDocument>,
  counts: (document: StoredDocument) => boolean = () => true,
): DataUsage => {
  const counted = (document: StoredDocument | null | undefined) =>
    document && counts(document)
      ? { documents: 1, bytes: document.bytes }
      : { documents: 0, bytes: 0 };
  return changes.reduce((total, { path, document }) => {
    const [removed, added] = [counted(current.get(path)), counted(document)];
    return {
      documents: total.documents - removed.documents + added.documents,
      bytes: total.bytes - removed.bytes + added.bytes,
    };
  }, before);
};

export const decideWrite = (
  access: DataAccess,
  batch: WriteBatch,
  { recentWrites, current, usage, lastWrittenByAuthor, version, at }: WriteState,
): WriteDecision => {
  const refused = batch.writes.find(({ path }) => !accessAllowsData(access, "write", path));
  if (refused) return { outcome: "forbidden", path: refused.path };
  const { count, perAuthor } = dataQuotas.writes;
  if (
    recentWrites.all + batch.writes.length > count ||
    recentWrites.author + batch.writes.length > perAuthor
  ) {
    return { outcome: "rate-limited" };
  }

  const authorId = access.principal.id;
  const result = applyWrites(batch, current, { version, authorId, at });
  if (result.outcome !== "written") return result;

  const after = usageAfter(usage, result.changes, current);
  if (exceedsQuota(dataQuotas, usage, after)) return { outcome: "quota-exceeded" };
  const authorAfter = usageAfter(
    lastWrittenByAuthor,
    result.changes,
    current,
    ({ updatedBy }) => updatedBy === authorId,
  );
  if (
    pageRoleOf(access.role) !== "owner" &&
    exceedsQuota(dataQuotas.perPerson, lastWrittenByAuthor, authorAfter)
  ) {
    return { outcome: "quota-exceeded" };
  }
  return { outcome: "apply", version, changes: result.changes, usage: after };
};
