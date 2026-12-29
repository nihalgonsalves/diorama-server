import { displayName } from "@diorama-server/core/auth/display-names";
import { type OrgUser, orgUserOf } from "@diorama-server/core/auth/principal";
import type {
  ContentBootstrap,
  ContentGrant,
  ContentGrantHolder,
  ContentStore,
  DraftRef,
  VersionRef,
} from "@diorama-server/core/content/content-store";
import { dataRulesSchema } from "@diorama-server/core/data/data-rules";
import {
  type FrameAncestors,
  frameAncestorsSchema,
} from "@diorama-server/protocol/frame-ancestors";
import { and, eq, exists, sql } from "drizzle-orm";
import { z } from "zod";

import { authorizedColumns, standingOf } from "./access.ts";
import {
  expiresWithinGrant,
  isExpired,
  isLive,
  liveGrantOf,
  principalColumns,
  sameMembership,
  versionOf,
} from "./columns.ts";
import type { Database } from "./database.ts";
import { fileColumns } from "./diorama-store.ts";
import { draftFileColumns } from "./draft-store.ts";
import { valueFor } from "./expressions.ts";
import {
  dioramaVersions,
  browserSessions,
  contentBootstraps,
  downloadTokens,
  draftFiles,
  grants,
  liveDioramas,
  liveDrafts,
  memberships,
  users,
  versionFiles,
} from "./schema.ts";

/** Grants for the top level, which no other site may frame, store none. */
const storedAncestorsSchema = frameAncestorsSchema.or(z.tuple([]).transform(() => undefined));

const holderColumns = (heldBy: ContentGrantHolder) => ({
  sessionIdHash: heldBy.kind === "session" ? heldBy.sessionIdHash : null,
  grantId: heldBy.kind === "oauth" ? heldBy.oauthGrantId : null,
});

const holderFrom = ({
  sessionIdHash,
  grantId,
}: {
  sessionIdHash: string | null;
  grantId: string | null;
}): ContentGrantHolder | undefined => {
  if (sessionIdHash !== null) return { kind: "session", sessionIdHash };
  if (grantId !== null) return { kind: "oauth", oauthGrantId: grantId };
  return undefined;
};

const pageFrom = (
  { versionId, draftId }: { versionId: string | null; draftId: string | null },
  frameAncestors: FrameAncestors | undefined,
) => {
  if (versionId !== null) return { kind: "version" as const, versionId, frameAncestors };
  return draftId === null || frameAncestors !== undefined
    ? undefined
    : { kind: "draft" as const, draftId, frameAncestors };
};

const bootstrapColumns = {
  userId: contentBootstraps.userId,
  orgId: contentBootstraps.orgId,
  sessionIdHash: contentBootstraps.sessionIdHash,
  grantId: contentBootstraps.grantId,
  frameAncestors: contentBootstraps.frameAncestors,
  dioramaId: contentBootstraps.dioramaId,
  versionId: contentBootstraps.versionId,
  draftId: contentBootstraps.draftId,
  bindingHash: contentBootstraps.bindingHash,
};

const isLiveBootstrap = (tokenHash: string) =>
  and(eq(contentBootstraps.tokenHash, tokenHash), isLive(contentBootstraps.expiresAt));

const bootstrapFrom = (
  row: Pick<typeof contentBootstraps.$inferSelect, keyof typeof bootstrapColumns>,
): ContentBootstrap | undefined => {
  const heldBy = holderFrom(row);
  const frameAncestors = storedAncestorsSchema.safeParse(row.frameAncestors);
  const page = frameAncestors.success ? pageFrom(row, frameAncestors.data) : undefined;
  if (!heldBy || !page) return undefined;
  const { userId, orgId, dioramaId, bindingHash } = row;
  const grant = { userId, orgId, dioramaId, ...page };
  if (bindingHash !== null) {
    return { binding: { kind: "browser", hash: bindingHash }, grant: { ...grant, heldBy } };
  }
  if (heldBy.kind !== "oauth" || page.frameAncestors !== undefined) return undefined;
  return { binding: { kind: "agent" }, grant: { ...grant, heldBy, frameAncestors: undefined } };
};

const holderIsLive = (db: Database, { userId, orgId, heldBy }: ContentGrant) =>
  exists(
    heldBy.kind === "session"
      ? db
          .select({ live: sql`1` })
          .from(browserSessions)
          .where(
            and(
              eq(browserSessions.idHash, heldBy.sessionIdHash),
              sameMembership(browserSessions, { userId, orgId }),
              isLive(browserSessions.expiresAt),
            ),
          )
      : db
          .select({ live: sql`1` })
          .from(grants)
          .where(liveGrantOf({ grantId: heldBy.oauthGrantId, userId, orgId })),
  );

const isDraftOf = ({ draftId, dioramaId, userId, orgId }: DraftRef & OrgUser) =>
  and(
    eq(liveDrafts.id, draftId),
    eq(liveDrafts.dioramaId, dioramaId),
    eq(liveDrafts.userId, userId),
    eq(liveDrafts.orgId, orgId),
  );

const downloadTokenFiles = (
  db: Database,
  tokenHash: string,
  { dioramaId, versionId }: VersionRef,
  path?: string,
) =>
  db
    .select({
      file: fileColumns,
      versionId: dioramaVersions.id,
      createdAt: dioramaVersions.createdAt,
      ...authorizedColumns(liveDioramas, downloadTokens.userId),
      principal: principalColumns,
    })
    .from(downloadTokens)
    .innerJoin(grants, liveGrantOf(downloadTokens))
    .innerJoin(memberships, sameMembership(memberships, downloadTokens))
    .innerJoin(dioramaVersions, eq(dioramaVersions.id, downloadTokens.versionId))
    .innerJoin(liveDioramas, eq(liveDioramas.id, dioramaVersions.dioramaId))
    .innerJoin(
      versionFiles,
      and(
        eq(versionFiles.versionId, dioramaVersions.id),
        path === undefined ? undefined : eq(versionFiles.path, path),
      ),
    )
    .where(
      and(
        eq(downloadTokens.tokenHash, tokenHash),
        eq(downloadTokens.dioramaId, dioramaId),
        eq(downloadTokens.versionId, versionId),
        eq(dioramaVersions.dioramaId, downloadTokens.dioramaId),
        isLive(downloadTokens.expiresAt),
      ),
    )
    .$dynamic();

export const createPostgresContentStore = (db: Database): ContentStore => ({
  saveBootstrap: async (page, tokenHash, { binding, grant }, ttl) => {
    const holder = holderColumns(grant.heldBy);
    const { dioramaId, versionId, draftId, userId, orgId } =
      page.kind === "draft"
        ? { ...page, versionId: null }
        : {
            dioramaId: page.access.dioramaId,
            versionId: page.versionId,
            draftId: null,
            ...orgUserOf(page.access.principal),
          };
    const bootstrap = db.select({
      tokenHash: valueFor(contentBootstraps.tokenHash, tokenHash),
      userId: valueFor(contentBootstraps.userId, userId),
      orgId: valueFor(contentBootstraps.orgId, orgId),
      sessionIdHash: valueFor(contentBootstraps.sessionIdHash, holder.sessionIdHash),
      grantId: valueFor(contentBootstraps.grantId, holder.grantId),
      frameAncestors: valueFor(contentBootstraps.frameAncestors, grant.frameAncestors ?? []),
      dioramaId: valueFor(contentBootstraps.dioramaId, dioramaId),
      versionId: valueFor(contentBootstraps.versionId, versionId),
      draftId: valueFor(contentBootstraps.draftId, draftId),
      bindingHash: valueFor(
        contentBootstraps.bindingHash,
        binding.kind === "browser" ? binding.hash : null,
      ),
      expiresAt: expiresWithinGrant(holder.grantId, ttl).as("expires_at"),
    });
    const [inserted] = await db
      .insert(contentBootstraps)
      .select(
        page.kind === "draft"
          ? bootstrap.from(liveDrafts).where(isDraftOf(page))
          : bootstrap.from(dioramaVersions).where(versionOf(dioramaId, page.versionId)),
      )
      .returning({ expiresAt: contentBootstraps.expiresAt });
    return inserted?.expiresAt;
  },

  findBootstrap: async (tokenHash) => {
    const [row] = await db
      .select({ ...bootstrapColumns, userName: users.name })
      .from(contentBootstraps)
      .innerJoin(users, eq(users.id, contentBootstraps.userId))
      .where(isLiveBootstrap(tokenHash));
    const bootstrap = row && bootstrapFrom(row);
    return bootstrap && { bootstrap, userName: displayName(row.userName) };
  },

  takeBootstrap: async (tokenHash) => {
    const [row] = await db
      .delete(contentBootstraps)
      .where(isLiveBootstrap(tokenHash))
      .returning(bootstrapColumns);
    return row && bootstrapFrom(row);
  },

  resolveDraftPath: async (grant, path) => {
    const [row] = await db
      .select({
        orgId: liveDrafts.orgId,
        baseVersionId: liveDrafts.baseVersionId,
        principal: principalColumns,
        file: draftFileColumns,
        dioramaId: liveDioramas.id,
        dioramaOrgId: liveDioramas.orgId,
        ownerId: liveDioramas.ownerId,
        standing: standingOf(liveDioramas, grant.userId),
      })
      .from(liveDrafts)
      .innerJoin(memberships, sameMembership(memberships, grant))
      .leftJoin(liveDioramas, eq(liveDioramas.id, liveDrafts.dioramaId))
      .leftJoin(draftFiles, and(eq(draftFiles.draftId, liveDrafts.id), eq(draftFiles.path, path)))
      .where(and(holderIsLive(db, grant), isDraftOf(grant)))
      .limit(1);
    if (!row) return undefined;
    const { orgId, principal, dioramaId, dioramaOrgId, ownerId, standing } = row;
    const draft = { orgId, principal, file: row.file ?? undefined };
    if (row.baseVersionId === null) return { ...draft, kind: "new" };
    const diorama =
      dioramaId === null || dioramaOrgId === null || ownerId === null
        ? undefined
        : { id: dioramaId, orgId: dioramaOrgId, ownerId, standing };
    return { ...draft, kind: "existing", diorama };
  },

  resolveFile: async (grant, path) => {
    const [row] = await db
      .select({
        file: fileColumns,
        title: dioramaVersions.title,
        ...authorizedColumns(liveDioramas, grant.userId),
        currentVersionId: liveDioramas.currentVersionId,
        principal: principalColumns,
      })
      .from(dioramaVersions)
      .innerJoin(liveDioramas, eq(liveDioramas.id, dioramaVersions.dioramaId))
      .innerJoin(memberships, sameMembership(memberships, grant))
      .leftJoin(
        versionFiles,
        and(eq(versionFiles.versionId, dioramaVersions.id), eq(versionFiles.path, path)),
      )
      .where(
        and(
          holderIsLive(db, grant),
          eq(dioramaVersions.id, grant.versionId),
          eq(dioramaVersions.dioramaId, grant.dioramaId),
        ),
      )
      .limit(1);
    return row && { ...row, file: row.file ?? undefined, title: row.title ?? undefined };
  },

  resolveData: async (grant) => {
    const [row] = await db
      .select({
        ...authorizedColumns(liveDioramas, grant.userId),
        principal: principalColumns,
        currentVersionId: liveDioramas.currentVersionId,
        dataRules: dioramaVersions.dataRules,
      })
      .from(liveDioramas)
      .innerJoin(dioramaVersions, eq(dioramaVersions.id, liveDioramas.currentVersionId))
      .innerJoin(memberships, sameMembership(memberships, grant))
      .where(and(holderIsLive(db, grant), eq(liveDioramas.id, grant.dioramaId)))
      .limit(1);
    return row && { ...row, dataRules: dataRulesSchema.parse(row.dataRules) };
  },

  saveDownloadToken: async (
    { dioramaId, principal },
    tokenHash,
    { versionId, oauthGrantId },
    ttl,
  ) => {
    const inserted = await db
      .insert(downloadTokens)
      .select(
        db
          .select({
            tokenHash: valueFor(downloadTokens.tokenHash, tokenHash),
            userId: valueFor(downloadTokens.userId, principal.id),
            orgId: valueFor(downloadTokens.orgId, principal.orgId),
            grantId: valueFor(downloadTokens.grantId, oauthGrantId),
            dioramaId: dioramaVersions.dioramaId,
            versionId: dioramaVersions.id,
            expiresAt: expiresWithinGrant(oauthGrantId, ttl).as("expires_at"),
          })
          .from(dioramaVersions)
          .where(versionOf(dioramaId, versionId)),
      )
      .returning({ expiresAt: downloadTokens.expiresAt });
    return inserted[0]?.expiresAt;
  },

  resolveDownloadTokenFile: async (tokenHash, version, path) => {
    const [row] = await downloadTokenFiles(db, tokenHash, version, path).limit(1);
    return (
      row && {
        file: row.file,
        id: row.id,
        orgId: row.orgId,
        ownerId: row.ownerId,
        standing: row.standing,
        principal: row.principal,
      }
    );
  },

  resolveDownloadTokenVersion: async (tokenHash, version) => {
    const rows = await downloadTokenFiles(db, tokenHash, version);
    const [first] = rows;
    return (
      first && {
        versionId: first.versionId,
        createdAt: first.createdAt,
        files: rows.map((row) => row.file),
        id: first.id,
        orgId: first.orgId,
        ownerId: first.ownerId,
        standing: first.standing,
        principal: first.principal,
      }
    );
  },

  deleteExpired: async () => {
    await Promise.all([
      db.delete(contentBootstraps).where(isExpired(contentBootstraps.expiresAt)),
      db.delete(downloadTokens).where(isExpired(downloadTokens.expiresAt)),
    ]);
  },
});
