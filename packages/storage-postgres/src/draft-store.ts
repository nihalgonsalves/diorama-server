import type { ExpectedDraft } from "@diorama-server/core/dioramas/diorama-store";
import type {
  Draft,
  DraftChangeOutcome,
  DraftFileChanges,
  DraftHolder,
  DraftStore,
} from "@diorama-server/core/dioramas/draft-store";
import { patched } from "@diorama-server/core/dioramas/file-changes";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";

import {
  expiresWithinGrant,
  isExpired,
  isLive,
  liveGrantOf,
  principalColumns,
  sameMembership,
  versionOf,
} from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { excluded, valueFor } from "./expressions.ts";
import {
  dioramaVersions,
  draftFiles,
  drafts,
  grants,
  memberships,
  versionFiles,
} from "./schema.ts";

const draftColumns = {
  id: drafts.id,
  userId: drafts.userId,
  orgId: drafts.orgId,
  oauthGrantId: drafts.grantId,
  dioramaId: drafts.dioramaId,
  baseVersionId: drafts.baseVersionId,
  revision: drafts.revision,
  expiresAt: drafts.expiresAt,
};

export const draftFileColumns = {
  path: draftFiles.path,
  sha256: draftFiles.sha256,
  size: draftFiles.size,
  contentType: draftFiles.contentType,
};

type DraftRow = DraftHolder & {
  id: string;
  dioramaId: string;
  baseVersionId: string | null;
  revision: number;
  expiresAt: Temporal.Instant;
};

const draftFromRow = ({ baseVersionId, ...row }: DraftRow): Draft =>
  baseVersionId === null ? { ...row, kind: "new" } : { ...row, kind: "existing", baseVersionId };

const isLiveDraft = (id: string) => and(eq(drafts.id, id), isLive(drafts.expiresAt));

const hasLiveToken = (tokenHash: string) =>
  and(eq(drafts.tokenHash, tokenHash), isLive(drafts.tokenExpiresAt));

const isLiveDraftOf = (id: string, holder: DraftHolder) =>
  and(isLiveDraft(id), sameMembership(drafts, holder), eq(drafts.grantId, holder.oauthGrantId));

const selectFiles = (db: Database | Transaction, draftId: string) =>
  db
    .select(draftFileColumns)
    .from(draftFiles)
    .where(eq(draftFiles.draftId, draftId))
    .orderBy(draftFiles.path);

const lockLiveDraft = async (tx: Transaction, draftId: string, condition?: SQL) => {
  const [draft] = await tx
    .select({ grantId: drafts.grantId, revision: drafts.revision })
    .from(drafts)
    .where(and(isLiveDraft(draftId), condition))
    .for("update");
  return draft;
};

export const lockDraftAt = async (tx: Transaction, { id, revision }: ExpectedDraft) => {
  const draft = await lockLiveDraft(tx, id);
  if (!draft) return { outcome: "draft-gone" as const };
  if (draft.revision !== revision) return { outcome: "draft-changed" as const };
  return { outcome: "unchanged" as const };
};

export const deleteDraft = async (tx: Transaction, { id }: ExpectedDraft) => {
  await tx.delete(drafts).where(eq(drafts.id, id));
};

const writeChanges = async (
  tx: Transaction,
  draftId: string,
  grantId: string,
  { files = [], remove = [] }: DraftFileChanges,
  ttl: Temporal.Duration,
) => {
  if (remove.length > 0) {
    await tx
      .delete(draftFiles)
      .where(and(eq(draftFiles.draftId, draftId), inArray(draftFiles.path, [...remove])));
  }
  if (files.length > 0) {
    await tx
      .insert(draftFiles)
      .values(files.map((file) => ({ draftId, ...file })))
      .onConflictDoUpdate({
        target: [draftFiles.draftId, draftFiles.path],
        set: {
          sha256: excluded(draftFiles.sha256),
          size: excluded(draftFiles.size),
          contentType: excluded(draftFiles.contentType),
        },
      });
  }
  const [changed] = await tx
    .update(drafts)
    .set({
      revision: sql`${drafts.revision} + 1`,
      expiresAt: expiresWithinGrant(grantId, ttl),
    })
    .where(eq(drafts.id, draftId))
    .returning({ revision: drafts.revision, expiresAt: drafts.expiresAt });
  if (!changed) throw new Error("Changing a locked draft returned no row");
  return { outcome: "changed" as const, ...changed };
};

export const createPostgresDraftStore = (db: Database): DraftStore => ({
  createDraft: async ({ oauthGrantId, baseVersionId, empty, ...draft }, ttl, token) =>
    db.transaction(async (tx) => {
      const [row] = await tx
        .insert(drafts)
        .values({
          ...draft,
          tokenHash: token.hash,
          tokenExpiresAt: expiresWithinGrant(oauthGrantId, token.ttl),
          grantId: oauthGrantId,
          baseVersionId: baseVersionId ?? null,
          expiresAt: expiresWithinGrant(oauthGrantId, ttl),
        })
        .returning({ ...draftColumns, tokenExpiresAt: drafts.tokenExpiresAt });
      if (!row) throw new Error("Creating a draft returned no row");
      const files =
        baseVersionId === undefined || empty
          ? []
          : await tx
              .insert(draftFiles)
              .select(
                tx
                  .select({
                    draftId: valueFor(draftFiles.draftId, draft.id),
                    path: versionFiles.path,
                    sha256: versionFiles.sha256,
                    size: versionFiles.size,
                    contentType: versionFiles.contentType,
                  })
                  .from(versionFiles)
                  .innerJoin(dioramaVersions, eq(dioramaVersions.id, versionFiles.versionId))
                  .where(versionOf(draft.dioramaId, baseVersionId)),
              )
              .returning(draftFileColumns);
      const { tokenExpiresAt, ...started } = row;
      return { draft: draftFromRow(started), files, tokenExpiresAt };
    }),

  renewToken: async (id, holder, token) => {
    const [row] = await db
      .update(drafts)
      .set({
        tokenHash: token.hash,
        tokenExpiresAt: expiresWithinGrant(holder.oauthGrantId, token.ttl),
      })
      .where(isLiveDraftOf(id, holder))
      .returning({ tokenExpiresAt: drafts.tokenExpiresAt });
    return row;
  },

  resolveToken: async (tokenHash) => {
    const [row] = await db
      .select({ draft: draftColumns, principal: principalColumns })
      .from(drafts)
      .innerJoin(grants, liveGrantOf(drafts))
      .innerJoin(memberships, sameMembership(memberships, drafts))
      .where(and(hasLiveToken(tokenHash), isLive(drafts.expiresAt)))
      .limit(1);
    return row && { draft: { ...draftFromRow(row.draft), tokenHash }, principal: row.principal };
  },

  getDraft: async (id, holder) => {
    const rows = await db
      .select({ draft: draftColumns, file: draftFileColumns })
      .from(drafts)
      .leftJoin(draftFiles, eq(draftFiles.draftId, drafts.id))
      .where(isLiveDraftOf(id, holder))
      .orderBy(draftFiles.path);
    const [first] = rows;
    return (
      first && {
        draft: draftFromRow(first.draft),
        files: rows.flatMap(({ file }) => (file === null ? [] : [file])),
      }
    );
  },

  getFile: async (draftId, path) => {
    const [file] = await db
      .select(draftFileColumns)
      .from(draftFiles)
      .where(and(eq(draftFiles.draftId, draftId), eq(draftFiles.path, path)));
    return file;
  },

  listFiles: async (draftId) => selectFiles(db, draftId),

  changeFiles: async ({ id: draftId, tokenHash }, changes, ttl, problemWith) =>
    db.transaction(async (tx): Promise<DraftChangeOutcome> => {
      const draft = await lockLiveDraft(tx, draftId, hasLiveToken(tokenHash));
      if (!draft) return { outcome: "gone" };
      const before = await selectFiles(tx, draftId);
      const missing = changes.remove?.find((path) => !before.some((file) => file.path === path));
      if (missing !== undefined) return { outcome: "missing-file", path: missing };
      const problem = problemWith(patched(before, changes.files ?? [], changes.remove));
      if (problem !== undefined) return { outcome: "invalid", message: problem };
      return writeChanges(tx, draftId, draft.grantId, changes, ttl);
    }),

  changeFilesAt: async (draft, changes, ttl) =>
    db.transaction(async (tx) => {
      const locked = await lockDraftAt(tx, draft);
      if (locked.outcome !== "unchanged") return locked;
      return writeChanges(tx, draft.id, draft.oauthGrantId, changes, ttl);
    }),

  reserveBytes: async (draftId, bytes, limit) => {
    const reserved = await db
      .update(drafts)
      .set({ bytesWritten: sql`${drafts.bytesWritten} + ${bytes}` })
      .where(and(eq(drafts.id, draftId), sql`${drafts.bytesWritten} + ${bytes} <= ${limit}`))
      .returning({ id: drafts.id });
    if (reserved.length > 0) return { outcome: "reserved" };
    return { outcome: (await db.$count(drafts, eq(drafts.id, draftId))) > 0 ? "full" : "gone" };
  },

  releaseBytes: async (draftId, bytes) => {
    await db
      .update(drafts)
      .set({ bytesWritten: sql`greatest(${drafts.bytesWritten} - ${bytes}, 0)` })
      .where(eq(drafts.id, draftId));
  },

  deleteExpired: async () => {
    await db.delete(drafts).where(isExpired(drafts.expiresAt));
  },
});
