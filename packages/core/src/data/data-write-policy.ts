import type { WriteBatch } from "@diorama-server/protocol/data";

import { type DataUsage, dataQuotas, exceedsQuota } from "./data-quotas.ts";
import { accessAllowsData, type DataAccess } from "./data-rules.ts";
import type { DataWriteResult } from "./data-store.ts";
import { applyWrites, type DocumentChange, type StoredDocument } from "./data-writes.ts";

export type WriteState = {
  recentWrites: { all: number; author: number };
  current: ReadonlyMap<string, StoredDocument>;
  usage: DataUsage;
  version: number;
  at: Temporal.Instant;
};

export type WriteDecision =
  | { outcome: "apply"; version: number; changes: DocumentChange[]; usage: DataUsage }
  | Exclude<DataWriteResult, { outcome: "written" }>;

export const decideWrite = (
  access: DataAccess,
  batch: WriteBatch,
  { recentWrites, current, usage, version, at }: WriteState,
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

  const result = applyWrites(batch, current, { version, authorId: access.principal.id, at });
  if (result.outcome !== "written") return result;

  const after = result.changes.reduce((total, { path, document }) => {
    const replaced = current.get(path);
    return {
      documents: total.documents - (replaced ? 1 : 0) + (document ? 1 : 0),
      bytes: total.bytes - (replaced?.bytes ?? 0) + (document?.bytes ?? 0),
    };
  }, usage);
  if (exceedsQuota(usage, after)) return { outcome: "quota-exceeded" };
  return { outcome: "apply", version, changes: result.changes, usage: after };
};
