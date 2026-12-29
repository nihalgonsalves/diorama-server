import { createConcurrencyQueue } from "@diorama-server/core/concurrency";
import type { DioramaLocation } from "@diorama-server/core/content/file-store";
import type { StoredContent } from "@diorama-server/core/dioramas/diorama-store";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import { eq, sql } from "drizzle-orm";

import { lockUntilTransactionEnds } from "./advisory-locks.ts";
import { isUnleased } from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { excluded, sumOrZero } from "./expressions.ts";
import { orgs, storedFiles } from "./schema.ts";

export const isNotBeingDeleted = isUnleased(storedFiles.deletionLeaseExpiresAt);

export const deletionEnded = { deletionLeaseId: null, deletionLeaseExpiresAt: null };

export const isPersonal = async (db: Database | Transaction, orgId: string) => {
  const [org] = await db.select({ kind: orgs.kind }).from(orgs).where(eq(orgs.id, orgId));
  return org?.kind === "personal";
};

class StorageFull extends Error {}

const countedFileBytes = async (tx: Transaction, orgId: string) => {
  const [stored] = await tx
    .select({
      bytes: sumOrZero(
        sql`greatest(${storedFiles.size}, ${personalOrgLimits.minCountedFileBytes}::int)`,
      ),
    })
    .from(storedFiles)
    .where(eq(storedFiles.orgId, orgId));
  return stored?.bytes ?? 0;
};

const recordFiles = async (
  db: Database | Transaction,
  { orgId, dioramaId }: DioramaLocation,
  contents: readonly StoredContent[],
) => {
  const reserved = await db
    .insert(storedFiles)
    .values(contents.map(({ sha256, size }) => ({ orgId, dioramaId, sha256, size })))
    .onConflictDoUpdate({
      target: [storedFiles.dioramaId, storedFiles.sha256],
      set: {
        size: sql`greatest(${storedFiles.size}, ${excluded(storedFiles.size)})`,
        reservedAt: excluded(storedFiles.reservedAt),
        ...deletionEnded,
      },
      setWhere: isNotBeingDeleted,
    })
    .returning({ grew: sql<boolean>`old.size is distinct from new.size` });
  return {
    outcome: reserved.length === contents.length ? "reserved" : "being-deleted",
    grew: reserved.some(({ grew }) => grew),
  } as const;
};

/** Waiting here and not in the database leaves the pool's connections to other orgs. */
const personalReservations = createConcurrencyQueue(1);

const reserveInPersonalOrg = async (
  db: Database,
  location: DioramaLocation,
  contents: readonly StoredContent[],
) => {
  try {
    return await db.transaction(async (tx) => {
      await lockUntilTransactionEnds(tx, "org-files", location.orgId);
      const { outcome, grew } = await recordFiles(tx, location, contents);
      if (grew && (await countedFileBytes(tx, location.orgId)) > personalOrgLimits.maxFileBytes) {
        throw new StorageFull();
      }
      return { outcome };
    });
  } catch (error) {
    if (error instanceof StorageFull) return { outcome: "storage-full" as const };
    throw error;
  }
};

export const reserveStorageIn = async (
  db: Database,
  location: DioramaLocation,
  files: readonly StoredContent[],
) => {
  // Sorted, so concurrent publishes lock the same rows in the same order.
  const contents = [...new Map(files.map((file) => [file.sha256, file])).values()].toSorted(
    (one, other) => (one.sha256 < other.sha256 ? -1 : 1),
  );
  if (contents.length === 0) return { outcome: "reserved" as const };
  if (!(await isPersonal(db, location.orgId))) {
    const { outcome } = await recordFiles(db, location, contents);
    return { outcome };
  }
  return personalReservations.run(location.orgId, async () =>
    reserveInPersonalOrg(db, location, contents),
  );
};
