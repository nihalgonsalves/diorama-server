import type { StoredContent } from "@diorama-server/core/dioramas/diorama-store";
import { sql } from "drizzle-orm";

import { isUnleased } from "./columns.ts";
import type { Database } from "./database.ts";
import { excluded } from "./expressions.ts";
import { storedFiles } from "./schema.ts";

export const isNotBeingDeleted = isUnleased(storedFiles.deletionLeaseExpiresAt);

export const deletionEnded = { deletionLeaseId: null, deletionLeaseExpiresAt: null };

export const reserveStorageIn = async (
  db: Database,
  orgId: string,
  dioramaId: string,
  files: readonly StoredContent[],
) => {
  // Sorted, so concurrent publishes lock the same rows in the same order.
  const contents = [...new Map(files.map((file) => [file.sha256, file])).values()].toSorted(
    (one, other) => (one.sha256 < other.sha256 ? -1 : 1),
  );
  if (contents.length === 0) return { outcome: "reserved" as const };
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
    .returning({ sha256: storedFiles.sha256 });
  return { outcome: reserved.length === contents.length ? "reserved" : "being-deleted" } as const;
};
