import type { DioramaLocation } from "@diorama-server/core/content/file-store";
import type { StoredContent } from "@diorama-server/core/dioramas/diorama-store";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import { eq, lte, or, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import { isUnleased } from "./columns.ts";
import { commitIf, type Database } from "./database.ts";
import { eachOf, excluded, now, selectRows } from "./expressions.ts";
import { orgs, storedFiles } from "./schema.ts";

export const isNotBeingDeleted = isUnleased(storedFiles.deletionLeaseExpiresAt);

export const deletionEnded = { deletionLeaseId: null, deletionLeaseExpiresAt: null };

export const isPersonal = async (db: Database, orgId: string) => {
  const [org] = await db.select({ kind: orgs.kind }).from(orgs).where(eq(orgs.id, orgId));
  return org?.kind === "personal";
};

const counted = (size: SQL | SQLiteColumn) =>
  sql`max(${size}, ${personalOrgLimits.minCountedFileBytes})`;

const fitsStorageLimit = (
  { orgId, dioramaId }: DioramaLocation,
  contents: readonly StoredContent[],
) => {
  const recorded = sql`select ${counted(storedFiles.size)} from ${storedFiles} where ${storedFiles.dioramaId} = ${dioramaId} and ${storedFiles.sha256} = value ->> 0`;
  const added = sql`(select sum(max(${counted(sql`(value ->> 1)`)} - coalesce((${recorded}), 0), 0)) from ${eachOf(contents.map(({ sha256, size }) => [sha256, size]))})`;
  const stored = sql`(select coalesce(sum(${counted(storedFiles.size)}), 0) from ${storedFiles} where ${storedFiles.orgId} = ${orgId})`;
  return or(eq(added, 0), lte(sql`${stored} + ${added}`, personalOrgLimits.maxFileBytes));
};

export const reserveStorageIn = async (
  db: Database,
  { orgId, dioramaId }: DioramaLocation,
  files: readonly StoredContent[],
) => {
  const contents = [...new Map(files.map((file) => [file.sha256, file])).values()];
  if (contents.length === 0) return { outcome: "reserved" as const };
  const rows = contents.map(({ sha256, size }) => ({
    orgId,
    dioramaId,
    sha256,
    size,
    ...deletionEnded,
  }));
  const insert = db
    .insert(storedFiles)
    .select(selectRows(storedFiles, rows, { reservedAt: now }))
    .onConflictDoUpdate({
      target: [storedFiles.dioramaId, storedFiles.sha256],
      set: {
        size: sql`max(${storedFiles.size}, ${excluded(storedFiles.size)})`,
        reservedAt: excluded(storedFiles.reservedAt),
        ...deletionEnded,
      },
      setWhere: isNotBeingDeleted,
    })
    .returning({ sha256: storedFiles.sha256 });
  const isPersonalOrg = await isPersonal(db, orgId);
  const saved = await commitIf(
    db,
    isPersonalOrg ? fitsStorageLimit({ orgId, dioramaId }, contents) : undefined,
    insert,
  );
  if (saved.type === "refused") return { outcome: "storage-full" as const };
  const [reserved] = saved.results;
  return { outcome: reserved.length === contents.length ? "reserved" : "being-deleted" } as const;
};
