import { randomUUIDv7 } from "node:crypto";

import { notFound } from "@diorama-server/core/auth/authorization";
import { roleAllows } from "@diorama-server/core/auth/diorama-actions";
import type { DioramaOwner } from "@diorama-server/core/auth/diorama-owner";
import type { Principal } from "@diorama-server/core/auth/principal";
import type { DioramaLocation } from "@diorama-server/core/content/file-store";
import type { DataRules } from "@diorama-server/core/data/data-rules";
import type {
  Diorama,
  DioramaForMember,
  DioramaStore,
  DeletedDiorama,
  DioramaVersion,
  Contributor,
  LookupScope,
  StoredFile,
  VersionFile,
} from "@diorama-server/core/dioramas/diorama-store";
import type { PageMetadata } from "@diorama-server/core/dioramas/page-metadata";
import type { Org } from "@diorama-server/core/orgs/org-store";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import {
  and,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  notInArray,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import {
  areEntriesFor,
  visibilityOf,
  hasOwnEntry,
  isEntryOf,
  isEveryoneEntry,
  isInSpaceAudience,
  isUsableBy,
  isMember,
  ownerOf,
  standingOf,
  lockMembers,
  readDataRules,
  recheckAccess,
} from "./access.ts";
import { librariesWith, notifyChanges, personLibraryOf } from "./change-feed.ts";
import {
  ago,
  countInWindow,
  nameOfUser,
  sameMembership,
  slugOfOrg,
  kindOfOrg,
  expiresIn,
} from "./columns.ts";
import { resolveThreads } from "./comment-store.ts";
import {
  contentContributorsOf,
  copyContentContributors,
  listContributors,
  recordContributor,
} from "./contributors.ts";
import type { Database, Transaction } from "./database.ts";
import { deleteDraft, lockDraftAt } from "./draft-store.ts";
import { existsIn, isPairBefore, now } from "./expressions.ts";
import {
  dioramaAccess,
  dioramaFilesToDelete,
  dioramaPins,
  dioramas,
  dioramaVersions,
  draftFiles,
  drafts,
  guestAccess,
  invitations,
  memberships,
  orgPublishes,
  spaces,
  storedFiles,
  users,
  versionFiles,
} from "./schema.ts";
import { isNotBeingDeleted, isPersonal, reserveStorageIn } from "./storage-reservations.ts";

const dioramaRowColumns = {
  id: dioramas.id,
  orgId: dioramas.orgId,
  orgSlug: slugOfOrg(dioramas.orgId),
  orgKind: kindOfOrg(dioramas.orgId),
  owner: ownerOf(dioramas),
  updatedAt: dioramas.updatedAt,
  archivedAt: dioramas.archivedAt,
  deletedAt: dioramas.deletedAt,
};

const versionColumnsFor = (viewerOrgId: string) => ({
  id: dioramaVersions.id,
  number: dioramaVersions.number,
  createdAt: dioramaVersions.createdAt,
  contentContributors: contentContributorsOf(dioramaVersions.dioramaId, viewerOrgId),
  title: dioramaVersions.title,
  description: dioramaVersions.description,
  thumbnailPath: dioramaVersions.thumbnailPath,
});

export const fileColumns = {
  path: versionFiles.path,
  sha256: versionFiles.sha256,
  size: versionFiles.size,
  contentType: versionFiles.contentType,
};

// Per owner, walking their dioramas in order is cheaper than a text index over every version.
const searchableText = new QueryBuilder()
  .select({
    text: sql`coalesce(${dioramaVersions.title}, '') || ' ' || coalesce(${dioramaVersions.description}, '')`,
  })
  .from(dioramaVersions)
  .where(eq(dioramaVersions.id, dioramas.currentVersionId));
const containing = (term: string) => `%${term.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;

type DioramaRow = Pick<
  typeof dioramas.$inferSelect,
  Exclude<keyof typeof dioramaRowColumns, "orgSlug" | "orgKind" | "owner">
> & { orgSlug: string; orgKind: Org["kind"]; owner: DioramaOwner };
type VersionRow = Pick<
  typeof dioramaVersions.$inferSelect,
  Exclude<keyof ReturnType<typeof versionColumnsFor>, "contentContributors">
> & { contentContributors: Contributor[] };

const isLiveDiorama = isNull(dioramas.deletedAt);
const isDeletedDiorama = isNotNull(dioramas.deletedAt);
const wasDeletedFor = (duration: Temporal.Duration) => lte(dioramas.deletedAt, ago(duration));

const owners = alias(users, "owners");
const owningSpaces = alias(spaces, "owning_spaces");

const selectAnyDioramas = (db: Database, principal: Principal, where: SQL | undefined) =>
  db
    .select({
      diorama: dioramaRowColumns,
      version: versionColumnsFor(principal.orgId),
      pinnedAt: dioramaPins.pinnedAt,
      standing: standingOf(dioramas, principal.id),
      ownerName: owners.name,
      spaceName: owningSpaces.name,
      visibility: visibilityOf(dioramas),
      hasOwnEntry: hasOwnEntry(dioramas.id, principal.id),
    })
    .from(dioramas)
    .innerJoin(dioramaVersions, eq(dioramaVersions.id, dioramas.currentVersionId))
    .leftJoin(owners, eq(owners.id, dioramas.ownerId))
    .leftJoin(owningSpaces, eq(owningSpaces.id, dioramas.spaceId))
    .leftJoin(
      dioramaPins,
      and(eq(dioramaPins.dioramaId, dioramas.id), eq(dioramaPins.userId, principal.id)),
    )
    .where(where);

const selectDioramas = (db: Database, principal: Principal, where: SQL | undefined) =>
  selectAnyDioramas(db, principal, and(isLiveDiorama, where));

const idsOfEntries = (db: Database, { orgId }: Principal, isMatch: SQL | undefined) =>
  db
    .select({ dioramaId: dioramaAccess.dioramaId })
    .from(dioramaAccess)
    .where(and(eq(dioramaAccess.orgId, orgId), isMatch));

const inOrgOf = (principal: Principal) =>
  and(eq(dioramas.orgId, principal.orgId), isMember(principal));

const isOpenToGuest = (db: Database, principal: Principal) =>
  and(
    ne(dioramas.orgId, principal.orgId),
    inArray(
      dioramas.id,
      db
        .select({ dioramaId: guestAccess.dioramaId })
        .from(guestAccess)
        .where(eq(guestAccess.userId, principal.id)),
    ),
    not(
      existsIn(
        memberships,
        sameMembership(memberships, { userId: principal.id, orgId: dioramas.orgId }),
      ),
    ),
  );

/** `authorize`'s rules for reading, except through a space, as conditions that an index can answer. */
const readableThrough = (db: Database, principal: Principal) => {
  const inOrg = inOrgOf(principal);
  const isSomeoneElses = or(isNull(dioramas.ownerId), ne(dioramas.ownerId, principal.id));
  const ownEntries = idsOfEntries(db, principal, isEntryOf(principal.id));
  const everyonesEntries = idsOfEntries(db, principal, isEveryoneEntry);
  return {
    ownership: and(inOrg, eq(dioramas.ownerId, principal.id)),
    ownEntry: and(inOrg, inArray(dioramas.id, ownEntries), isSomeoneElses),
    guest: isOpenToGuest(db, principal),
    onlyEveryonesEntry: and(
      inOrg,
      inArray(dioramas.id, everyonesEntries),
      isSomeoneElses,
      notInArray(dioramas.id, ownEntries),
    ),
  };
};

const isReadable = (db: Database, principal: Principal) =>
  or(
    and(
      inOrgOf(principal),
      or(
        eq(dioramas.ownerId, principal.id),
        existsIn(dioramaAccess, areEntriesFor(dioramas.id, principal.id)),
        isInSpaceAudience(dioramas, principal.id),
      ),
    ),
    isOpenToGuest(db, principal),
  );

const isInUsableSpace = (db: Database, principal: Principal) =>
  and(
    inOrgOf(principal),
    inArray(
      dioramas.spaceId,
      db.select({ id: spaces.id }).from(spaces).where(isUsableBy(principal)),
    ),
  );

/** Each condition is its own query, so that each can use its own index. */
const newestIds = (
  db: Database,
  anyOf: [SQL | undefined, ...(SQL | undefined)[]],
  where: SQL | undefined,
  limit: number,
) => {
  const matching = (condition: SQL | undefined) =>
    db
      .select({ id: dioramas.id })
      .from(dioramas)
      .where(and(isLiveDiorama, condition, where))
      .orderBy(desc(dioramas.updatedAt), desc(dioramas.id))
      .limit(limit);
  return sql.join(
    anyOf.map((condition) => sql`(${matching(condition)})`),
    sql` union all `,
  );
};

const versionFromRow = (version: VersionRow): DioramaVersion => ({
  id: version.id,
  number: version.number,
  createdAt: version.createdAt,
  contentContributors: version.contentContributors,
  title: version.title ?? undefined,
  description: version.description ?? undefined,
  thumbnailPath: version.thumbnailPath ?? undefined,
});

const dioramaFromRows = (
  { archivedAt, deletedAt, ...diorama }: DioramaRow,
  version: VersionRow,
  pinnedAt?: Temporal.Instant | null,
): Diorama => ({
  ...diorama,
  archived: archivedAt !== null,
  deletedAt: deletedAt ?? undefined,
  ...(pinnedAt === undefined ? {} : { pinned: pinnedAt !== null }),
  currentVersion: versionFromRow(version),
});

type SelectedRow = Awaited<ReturnType<typeof selectAnyDioramas>>[number];

const dioramaForMember = ({
  diorama,
  version,
  pinnedAt,
  ownerName,
  spaceName,
  ...forMember
}: SelectedRow): DioramaForMember => ({
  ...dioramaFromRows(diorama, version, pinnedAt),
  ...forMember,
  ownerName: ownerName ?? spaceName ?? undefined,
});

const deletedFromRows = (rows: SelectedRow[]) =>
  rows.flatMap((row): (DeletedDiorama & DioramaForMember)[] => {
    const { deletedAt } = row.diorama;
    return deletedAt === null ? [] : [{ ...dioramaForMember(row), deletedAt }];
  });

const isStoredFileIn = (files: readonly StoredFile[]) =>
  or(
    ...files.map(({ dioramaId, sha256 }) =>
      and(eq(storedFiles.dioramaId, dioramaId), eq(storedFiles.sha256, sha256)),
    ),
  ) ?? sql`false`;

const isStoredFileAmong = (files: SQLWrapper) =>
  sql`(${storedFiles.dioramaId}, ${storedFiles.sha256}) in ${files}`;

const inVersion = exists(
  new QueryBuilder()
    .select({ used: sql`1` })
    .from(dioramaVersions)
    .innerJoin(versionFiles, eq(versionFiles.versionId, dioramaVersions.id))
    .where(
      and(
        eq(dioramaVersions.dioramaId, storedFiles.dioramaId),
        eq(versionFiles.sha256, storedFiles.sha256),
      ),
    ),
);

/** Expired drafts count until they are deleted, because one can still be publishing. */
const inDraft = exists(
  new QueryBuilder()
    .select({ used: sql`1` })
    .from(drafts)
    .innerJoin(draftFiles, eq(draftFiles.draftId, drafts.id))
    .where(
      and(eq(drafts.dioramaId, storedFiles.dioramaId), eq(draftFiles.sha256, storedFiles.sha256)),
    ),
);

const selectFiles = (db: Database, dioramaId: string, versionId: string) =>
  db
    .select(fileColumns)
    .from(dioramaVersions)
    .innerJoin(versionFiles, eq(versionFiles.versionId, dioramaVersions.id))
    .where(and(eq(dioramaVersions.id, versionId), eq(dioramaVersions.dioramaId, dioramaId)));

const insertVersion = async (
  tx: Transaction,
  version: PageMetadata & {
    id: string;
    dioramaId: string;
    number: number | SQL<number>;
    createdBy: string;
    dataRules: DataRules;
  },
  files: VersionFile[],
  viewerOrgId: string,
) => {
  const { dioramaId, createdBy: userId } = version;
  await recordContributor(tx, { dioramaId, userId, kind: "content" });
  const [inserted] = await tx
    .insert(dioramaVersions)
    .values(version)
    .returning(versionColumnsFor(viewerOrgId));
  if (!inserted) throw new Error("Inserting a version returned no row");
  await tx.insert(versionFiles).values(files.map((file) => ({ versionId: version.id, ...file })));
  return inserted;
};

const purgeIn = async (tx: Transaction, { orgId, dioramaId }: DioramaLocation, condition?: SQL) => {
  const libraries = await librariesWith(tx, [dioramaId]);
  const purged = await tx
    .delete(dioramas)
    .where(and(eq(dioramas.id, dioramaId), condition))
    .returning({ id: dioramas.id });
  if (purged.length === 0) return notFound;
  await tx.insert(dioramaFilesToDelete).values({ orgId, dioramaId });
  await notifyChanges(tx, libraries);
  return { outcome: "purged" as const };
};

export const purgeIf = async (
  db: Database,
  location: DioramaLocation,
  condition: SQL | undefined,
) => db.transaction(async (tx) => purgeIn(tx, location, condition));

export const createPostgresDioramaStore = (db: Database): DioramaStore => ({
  getDiorama: async (id, principal) => {
    const [row] = await selectDioramas(db, principal, eq(dioramas.id, id)).limit(1);
    return row && dioramaForMember(row);
  },

  getDeletedDiorama: async (id, principal) => {
    const rows = await selectAnyDioramas(
      db,
      principal,
      and(eq(dioramas.id, id), isDeletedDiorama),
    ).limit(1);
    return deletedFromRows(rows)[0];
  },

  listRestorableBy: async (principal, { limit, after, offset = 0 }) => {
    const rows = await selectAnyDioramas(
      db,
      principal,
      and(
        or(readableThrough(db, principal).ownership, isInUsableSpace(db, principal)),
        isDeletedDiorama,
        after && isPairBefore([dioramas.deletedAt, dioramas.id], [after.deletedAt, after.id]),
      ),
    )
      .orderBy(desc(dioramas.deletedAt), desc(dioramas.id))
      .limit(limit)
      .offset(offset);
    return deletedFromRows(rows);
  },

  getDataRules: async (id, principal) => readDataRules(db, id, principal),

  listContributors: async ({ dioramaId, principal }) =>
    listContributors(db, dioramaId, principal.orgId),

  listVisibleTo: async (principal, { limit, after, offset = 0, terms, archived, scope }) => {
    const { ownership, ownEntry, guest, onlyEveryonesEntry } = readableThrough(db, principal);
    const conditions: Record<LookupScope, [SQL | undefined, ...(SQL | undefined)[]]> = {
      direct: [ownership, ownEntry, guest],
      owned: [ownership],
      shared: [ownEntry, guest],
      everyone: [onlyEveryonesEntry],
      all: [ownership, ownEntry, guest, onlyEveryonesEntry, isInUsableSpace(db, principal)],
    };
    const page = newestIds(
      db,
      conditions[scope],
      and(
        archived ? isNotNull(dioramas.archivedAt) : isNull(dioramas.archivedAt),
        after && isPairBefore([dioramas.updatedAt, dioramas.id], [after.updatedAt, after.id]),
        ...terms.map((term) => ilike(sql`${searchableText}`, containing(term))),
      ),
      offset + limit,
    );
    const rows = await selectDioramas(db, principal, sql`${dioramas.id} in (${page})`)
      .orderBy(desc(dioramas.updatedAt), desc(dioramas.id))
      .limit(limit)
      .offset(offset);
    return rows.map(dioramaForMember);
  },

  listInSpace: async (principal, spaceId, { limit, after, offset = 0, terms, archived }) => {
    const [space] = await db
      .select({ id: spaces.id, name: spaces.name })
      .from(spaces)
      .where(and(eq(spaces.id, spaceId), isUsableBy(principal)));
    if (!space) return notFound;
    const rows = await selectDioramas(
      db,
      principal,
      and(
        eq(dioramas.spaceId, spaceId),
        isInUsableSpace(db, principal),
        archived ? isNotNull(dioramas.archivedAt) : isNull(dioramas.archivedAt),
        after && isPairBefore([dioramas.updatedAt, dioramas.id], [after.updatedAt, after.id]),
        ...terms.map((term) => ilike(sql`${searchableText}`, containing(term))),
      ),
    )
      .orderBy(desc(dioramas.updatedAt), desc(dioramas.id))
      .limit(limit)
      .offset(offset);
    return { outcome: "listed", space, dioramas: rows.map(dioramaForMember) };
  },

  listPinnedBy: async (principal, limit) => {
    const rows = await selectDioramas(
      db,
      principal,
      and(isReadable(db, principal), isNull(dioramas.archivedAt), isNotNull(dioramaPins.pinnedAt)),
    )
      .orderBy(desc(dioramaPins.pinnedAt), desc(dioramas.id))
      .limit(limit);
    return rows.map(dioramaForMember);
  },

  setPinned: async ({ dioramaId, principal: { id: userId } }, pinned) => {
    await db.transaction(async (tx) => {
      const changed = await (pinned
        ? tx
            .insert(dioramaPins)
            .values({ userId, dioramaId })
            .onConflictDoNothing()
            .returning({ userId: dioramaPins.userId })
        : tx
            .delete(dioramaPins)
            .where(and(eq(dioramaPins.userId, userId), eq(dioramaPins.dioramaId, dioramaId)))
            .returning({ userId: dioramaPins.userId }));
      await notifyChanges(tx, changed.map(personLibraryOf));
    });
  },

  setArchived: async (access, archived) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId } = current;
      const changed = await tx
        .update(dioramas)
        .set({ archivedAt: archived ? now : null })
        .where(
          and(
            eq(dioramas.id, dioramaId),
            archived ? isNull(dioramas.archivedAt) : isNotNull(dioramas.archivedAt),
          ),
        )
        .returning({ id: dioramas.id });
      if (changed.length > 0) await notifyChanges(tx, await librariesWith(tx, [dioramaId]));
      return { outcome: "changed" };
    }),

  getVersion: async ({ dioramaId, principal }, versionId) => {
    const [row] = await db
      .select(versionColumnsFor(principal.orgId))
      .from(dioramaVersions)
      .where(and(eq(dioramaVersions.id, versionId), eq(dioramaVersions.dioramaId, dioramaId)))
      .limit(1);
    return row && versionFromRow(row);
  },

  listVersions: async ({ dioramaId, principal }, { limit, before }) => {
    const rows = await db
      .select({
        ...versionColumnsFor(principal.orgId),
        contentContributors: contentContributorsOf(dioramaId, principal.orgId),
        publisherId: dioramaVersions.createdBy,
        publisherName: nameOfUser(dioramaVersions.createdBy, principal.orgId),
      })
      .from(dioramaVersions)
      .where(
        and(
          eq(dioramaVersions.dioramaId, dioramaId),
          before === undefined ? undefined : lt(dioramaVersions.number, before),
        ),
      )
      .orderBy(desc(dioramaVersions.number))
      .limit(limit);
    return rows.map(({ publisherId, publisherName, ...version }) =>
      Object.assign(versionFromRow(version), {
        publisher: { id: publisherId ?? undefined, name: publisherName ?? undefined },
      }),
    );
  },

  listFiles: async ({ dioramaId }, versionId) => {
    // Every version has at least an index.html, so no rows means no such version.
    const files = await selectFiles(db, dioramaId, versionId).orderBy(versionFiles.path);
    return files.length === 0 ? undefined : files;
  },

  storedHashes: async ({ dioramaId }, sha256s) => {
    if (sha256s.length === 0) return new Set();
    const rows = await db
      .selectDistinct({ sha256: versionFiles.sha256 })
      .from(versionFiles)
      .innerJoin(dioramaVersions, eq(dioramaVersions.id, versionFiles.versionId))
      .where(and(eq(dioramaVersions.dioramaId, dioramaId), inArray(versionFiles.sha256, sha256s)));
    return new Set(rows.map((row) => row.sha256));
  },

  reservePublish: async (orgId) => {
    if (!(await isPersonal(db, orgId))) return { outcome: "reserved" };
    const reserved = await db
      .insert(orgPublishes)
      .values({ orgId, count: 1 })
      .onConflictDoUpdate({
        target: orgPublishes.orgId,
        ...countInWindow(orgPublishes, personalOrgLimits.publishes),
      })
      .returning({ orgId: orgPublishes.orgId });
    return { outcome: reserved.length > 0 ? "reserved" : "limited" };
  },

  tryReserveStorage: async (location, files) => reserveStorageIn(db, location, files),

  createDiorama: async ({ id, orgId, ownerId, page, dataRules, files, copiedFrom, draft }) =>
    db.transaction(async (tx) => {
      if (draft) {
        // Ending a membership locks it before its drafts, so a publish does too.
        await lockMembers(tx, orgId, [ownerId]);
        const locked = await lockDraftAt(tx, draft);
        if (locked.outcome !== "unchanged") return locked;
      }
      if (copiedFrom) {
        // A purge of the source deletes its contributors, so it waits or has already happened.
        const source = await recheckAccess(tx, copiedFrom, "share");
        if (source.outcome !== "allowed") return { outcome: "not-found" };
      }
      const versionId = randomUUIDv7();
      const [diorama] = await tx
        .insert(dioramas)
        .values({ id, orgId, ownerId, currentVersionId: versionId })
        .returning(dioramaRowColumns);
      if (!diorama) throw new Error("Creating a diorama returned no row");
      if (copiedFrom) await copyContentContributors(tx, copiedFrom.dioramaId, id);
      const version = await insertVersion(
        tx,
        { id: versionId, dioramaId: id, number: 1, createdBy: ownerId, dataRules, ...page },
        files,
        orgId,
      );
      if (draft) await deleteDraft(tx, draft);
      await notifyChanges(tx, await librariesWith(tx, [id]));
      return { outcome: "created", diorama: dioramaFromRows(diorama, version) };
    }),

  publishVersion: async (access, { baseVersionId, page, dataRules, files, resolves, draft }) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      if (draft) {
        const locked = await lockDraftAt(tx, draft);
        if (locked.outcome !== "unchanged") return locked;
      }
      const versionId = randomUUIDv7();
      const [diorama] = await tx
        .update(dioramas)
        .set({
          currentVersionId: versionId,
          updatedAt: now,
          ...(roleAllows(current.role, "archive") ? { archivedAt: null } : {}),
        })
        .where(and(eq(dioramas.id, dioramaId), eq(dioramas.currentVersionId, baseVersionId)))
        .returning({
          ...dioramaRowColumns,
          unarchived: sql<boolean>`old.archived_at is not null and new.archived_at is null`,
        });
      if (!diorama) {
        const [{ currentVersionId } = {}] = await tx
          .select({ currentVersionId: dioramas.currentVersionId })
          .from(dioramas)
          .where(eq(dioramas.id, dioramaId));
        if (currentVersionId === undefined) throw new Error("A locked diorama has no row");
        return { outcome: "conflict" as const, currentVersionId };
      }

      const version = await insertVersion(
        tx,
        {
          id: versionId,
          dioramaId,
          number: sql`(select ${dioramaVersions.number} + 1 from ${dioramaVersions} where ${dioramaVersions.id} = ${baseVersionId})`,
          createdBy: principal.id,
          dataRules,
          ...page,
        },
        files,
        principal.orgId,
      );

      if (resolves) await resolveThreads(tx, resolves.access, resolves.threadIds);
      if (draft) await deleteDraft(tx, draft);
      await notifyChanges(tx, [
        { subjectId: dioramaId, topic: "versions" },
        ...(await librariesWith(tx, [dioramaId])),
      ]);
      const { unarchived, ...row } = diorama;
      return {
        outcome: "published" as const,
        diorama: dioramaFromRows(row, version),
        unarchived,
      };
    }),

  restoreDiorama: async (access) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId } = current;
      await tx.update(dioramas).set({ deletedAt: null }).where(eq(dioramas.id, dioramaId));
      await notifyChanges(tx, await librariesWith(tx, [dioramaId]));
      return { outcome: "restored" };
    }),

  purgeDiorama: async (access) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, diorama } = current;
      return purgeIn(tx, { orgId: diorama.orgId, dioramaId });
    }),

  listLongDeleted: async (deletedFor, limit) =>
    db
      .select({ orgId: dioramas.orgId, dioramaId: dioramas.id })
      .from(dioramas)
      .where(wasDeletedFor(deletedFor))
      .orderBy(dioramas.deletedAt)
      .limit(limit),

  purgeLongDeleted: async (location, deletedFor) =>
    purgeIf(db, location, wasDeletedFor(deletedFor)),

  leaseUnusedFiles: async (reservedFor, leaseFor, limit) => {
    // One statement, so that a draft which publishes meanwhile is seen as a draft or as a version.
    const due = db.$with("due").as(
      db
        .select({
          dioramaId: storedFiles.dioramaId,
          sha256: storedFiles.sha256,
          inVersion: sql<boolean>`${inVersion}`.as("in_version"),
          inDraft: sql<boolean>`${inDraft}`.as("in_draft"),
        })
        .from(storedFiles)
        .where(and(lte(storedFiles.reservedAt, ago(reservedFor)), isNotBeingDeleted))
        .orderBy(storedFiles.reservedAt)
        .limit(limit)
        .for("update", { skipLocked: true }),
    );
    const id = crypto.randomUUID();
    const ifUnused = (value: SQL) =>
      sql`case when not ${due.inVersion} and not ${due.inDraft} then ${value} end`;
    const checked = await db
      .with(due)
      .update(storedFiles)
      .set({
        reservedAt: sql`case when ${due.inVersion} then null when ${due.inDraft} then ${now} else ${storedFiles.reservedAt} end`,
        deletionLeaseId: ifUnused(sql`${id}::uuid`),
        deletionLeaseExpiresAt: ifUnused(expiresIn(leaseFor)),
      })
      .from(due)
      .where(and(eq(storedFiles.dioramaId, due.dioramaId), eq(storedFiles.sha256, due.sha256)))
      .returning({
        orgId: storedFiles.orgId,
        dioramaId: storedFiles.dioramaId,
        sha256: storedFiles.sha256,
        leaseId: storedFiles.deletionLeaseId,
      });
    return {
      checked: checked.length,
      lease: {
        id,
        files: checked.flatMap(({ leaseId, ...file }) => (leaseId === null ? [] : [file])),
      },
    };
  },

  endDeletionLease: async ({ id, files }, deleted) => {
    // Locked in the order in which `reserveStorageIn` locks them.
    const leased = (among: readonly StoredFile[]) =>
      db
        .select({ dioramaId: storedFiles.dioramaId, sha256: storedFiles.sha256 })
        .from(storedFiles)
        .where(and(isStoredFileIn(among), eq(storedFiles.deletionLeaseId, id)))
        .orderBy(storedFiles.dioramaId, storedFiles.sha256)
        .for("update");
    await db.delete(storedFiles).where(isStoredFileAmong(leased(deleted)));
    await db
      .update(storedFiles)
      .set({ reservedAt: now })
      .where(isStoredFileAmong(leased(files)));
  },

  takeFilesToDelete: async (queuedFor, limit) => {
    const due = db
      .select({ dioramaId: dioramaFilesToDelete.dioramaId })
      .from(dioramaFilesToDelete)
      .where(lte(dioramaFilesToDelete.requestedAt, ago(queuedFor)))
      .orderBy(dioramaFilesToDelete.requestedAt)
      .limit(limit)
      .for("update", { skipLocked: true });
    return db
      .update(dioramaFilesToDelete)
      .set({ requestedAt: now })
      .where(inArray(dioramaFilesToDelete.dioramaId, due))
      .returning({
        orgId: dioramaFilesToDelete.orgId,
        dioramaId: dioramaFilesToDelete.dioramaId,
      });
  },

  releaseStorage: async (dioramaId) => {
    await db.delete(storedFiles).where(eq(storedFiles.dioramaId, dioramaId));
  },

  dequeueFileDeletion: async (dioramaId) => {
    await db.delete(dioramaFilesToDelete).where(eq(dioramaFilesToDelete.dioramaId, dioramaId));
  },

  deleteDiorama: async (access) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId } = current;
      await tx.update(dioramas).set({ deletedAt: now }).where(eq(dioramas.id, dioramaId));
      await tx.delete(invitations).where(eq(invitations.dioramaId, dioramaId));
      // Watchers read again, and find it missing.
      await notifyChanges(tx, [
        { subjectId: dioramaId, topic: "comments" },
        { subjectId: dioramaId, topic: "versions" },
        ...(await librariesWith(tx, [dioramaId])),
      ]);
      return { outcome: "deleted" };
    }),
});
