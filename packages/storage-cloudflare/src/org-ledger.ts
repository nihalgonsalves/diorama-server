import type { DataUsage } from "@diorama-server/core/data/data-quotas";
import { recordContributor } from "@diorama-server/storage-sqlite/contributors";
import {
  fitsPersonalLimit,
  orgDataBytes,
  upsertUsage,
} from "@diorama-server/storage-sqlite/data-rows";
import { commitIf, type Database } from "@diorama-server/storage-sqlite/database";
import { existsIn } from "@diorama-server/storage-sqlite/expressions";
import { dioramas, pageData } from "@diorama-server/storage-sqlite/schema";
import { and, eq, ne, sql } from "drizzle-orm";

/**
 * One org's dioramas are in many objects, so its limit is counted in D1's `page_data`. Growth is
 * counted there before the object commits it: a crash between the two counts too much, never too
 * little.
 */
export const reserveGrowth = async (
  d1: Database,
  { dioramaId, orgId, authorId }: { dioramaId: string; orgId: string; authorId: string },
  usage: DataUsage,
) => {
  const others = orgDataBytes(orgId, ne(dioramas.id, dioramaId));
  const reserved = await commitIf(
    d1,
    and(
      existsIn(dioramas, eq(dioramas.id, dioramaId)),
      fitsPersonalLimit(orgId, sql`${others} + ${usage.bytes}`),
    ),
    upsertUsage(d1, dioramaId, usage),
    recordContributor(d1, { dioramaId, userId: authorId, kind: "data" }),
  );
  return reserved.type === "committed" ? "reserved" : "refused";
};

export const settleUsage = async (d1: Database, dioramaId: string, usage: DataUsage) => {
  await d1.update(pageData).set(usage).where(eq(pageData.dioramaId, dioramaId));
};
