import { randomUUIDv7 } from "node:crypto";

import { authorize, type DioramaAccess, notFound } from "../../auth/authorization.ts";
import type { Principal } from "../../auth/principal.ts";
import type { CommentStore } from "../../comments/comment-store.ts";
import { unresolvableThread } from "../../comments/resolvable-threads.ts";
import { type DioramaLocation, locationOf } from "../../content/file-store.ts";
import { utf8 } from "../../crypto/encoding.ts";
import { typeId } from "../../type-ids.ts";
import { appIconLimits, isAppIcon } from "../app-icon.ts";
import { type AppSettings, manifestPath, parseManifest } from "../diorama-manifest.ts";
import { entryFile as entryPath } from "../diorama-paths.ts";
import type {
  Diorama,
  DioramaForMember,
  DioramaStore,
  ExpectedDraft,
  PublishOutcome,
  ThreadsToResolve,
  VersionFile,
} from "../diorama-store.ts";
import type { DraftWithFiles } from "../draft-store.ts";
import {
  applyChanges,
  type FileChanges,
  type NewFile,
  patched,
  type PublishFile,
} from "../file-changes.ts";
import { readPageMetadata, rewritePageDetails } from "../page-metadata.ts";
import { reserveStorage } from "../storage-reservations.ts";
import {
  isJpeg,
  isUploadedThumbnail,
  type ThumbnailChange,
  uploadedThumbnailPath,
} from "../uploaded-thumbnail.ts";
import { hashFiles, problemWithFiles, versionFile, writtenAndRemoved } from "../version-files.ts";

import type { AccessLookup } from "./access-lookup.ts";
import {
  draftGone,
  invalid,
  type PublishFailure,
  publishesLimited,
  storageFull,
} from "./outcomes.ts";
import type { StoredFiles } from "./stored-files.ts";

const draftChangedDuringPublish =
  "The draft changed while it was publishing. Nothing was published. Call publish_draft again to publish the draft as it is now.";

type ReplaceTarget = {
  kind: "replace";
  access: DioramaAccess<"publish", DioramaForMember>;
  baseVersionId: string;
  baseFiles: readonly VersionFile[];
  resolves: ThreadsToResolve | undefined;
};
type CreateTarget = { kind: "create"; id: string; copiedFrom?: DioramaAccess<"read"> };
type PublishTarget = CreateTarget | ReplaceTarget;

export type PublishResult =
  | {
      outcome: "published";
      diorama: DioramaForMember;
      files: VersionFile[];
      changedPaths: string[];
      removedPaths: string[];
      warnings: string[];
      resolvedCommentIds: string[];
      unarchived: boolean;
    }
  | PublishFailure;

const unpublished = (
  failure: Exclude<PublishOutcome, { outcome: "published" }>,
): PublishFailure => {
  if (failure.outcome === "draft-changed") return invalid(draftChangedDuringPublish);
  if (failure.outcome === "draft-gone") return invalid(draftGone);
  return failure;
};

const appIconWarnings = (app: AppSettings | undefined, files: readonly VersionFile[]) =>
  app?.icon === undefined || files.some((file) => file.path === app.icon && isAppIcon(file))
    ? []
    : [
        `app.icon in ${manifestPath} isn't a ${appIconLimits.formats} file of this version of at most ${appIconLimits.maxBytes / 1024} KiB, so the installed app has the default icon.`,
      ];

const conflictWith = (diorama: Diorama, baseVersionId: string) =>
  diorama.currentVersion.id === baseVersionId
    ? undefined
    : { outcome: "conflict" as const, currentVersionId: diorama.currentVersion.id };

export const createPublishing = ({
  principal,
  dioramas,
  comments,
  accessLookup: { getAllowed, getReadable, currentFiles },
  storedFiles: { readText, textFileIn, uploadContents, copyContents },
}: {
  principal: Principal;
  dioramas: DioramaStore;
  comments: CommentStore;
  accessLookup: AccessLookup;
  storedFiles: StoredFiles;
}) => {
  const newLocation = (id: string) => locationOf({ id, orgId: principal.orgId });
  const targetLocation = (target: PublishTarget) =>
    target.kind === "create" ? newLocation(target.id) : locationOf(target.access.diorama);

  const publishedText = async (
    location: DioramaLocation,
    publishFiles: readonly PublishFile[],
    path: string,
  ) => {
    const file = publishFiles.find((candidate) => candidate.path === path);
    if (!file) return undefined;
    return "content" in file ? utf8.decode(file.content) : readText(location, versionFile(file));
  };

  const publishableAt = async (dioramaId: string, baseVersionId: string) => {
    const access = await getAllowed(dioramaId, "publish");
    if (access.outcome !== "allowed") return access;
    return (
      conflictWith(access.diorama, baseVersionId) ?? { outcome: "publishable" as const, access }
    );
  };

  /** Checks a publish on `baseVersionId` before it stores any file, and again when it publishes. */
  const replacing = async (
    dioramaId: string,
    baseVersionId: string,
    resolves: readonly string[],
  ): Promise<{ outcome: "replacing"; target: ReplaceTarget } | PublishFailure> => {
    const base = await publishableAt(dioramaId, baseVersionId);
    if (base.outcome !== "publishable") return base;
    const { access } = base;
    const threadIds = [...new Set(resolves)];
    const [baseFiles, found] = await Promise.all([
      currentFiles(access),
      comments.getRefs(threadIds),
    ]);
    const resolveAccess = authorize(principal, "resolve_comment", access.diorama);
    if (resolveAccess.outcome !== "allowed") return resolveAccess;
    const refused = unresolvableThread(resolveAccess, threadIds, found);
    if (refused?.reason === "started-by-someone-else") return refused.refusal;
    if (refused?.reason === "not-found") {
      return invalid(
        `${typeId("cmt", refused.id)} in resolves is not a comment thread on this diorama. Nothing was published.`,
      );
    }
    if (refused?.reason === "reply") {
      return invalid(
        `${typeId("cmt", refused.id)} in resolves is a reply: give its thread's id, ${typeId("cmt", refused.threadId)}. Nothing was published.`,
      );
    }
    return {
      outcome: "replacing",
      target: {
        kind: "replace",
        access,
        baseVersionId,
        baseFiles,
        resolves: { access: resolveAccess, threadIds },
      },
    };
  };

  const storeContents = async (
    target: PublishTarget,
    contents: ReadonlyMap<string, Uint8Array<ArrayBuffer>>,
  ) => {
    const location = targetLocation(target);
    const held =
      target.kind === "create"
        ? new Set<string>()
        : await dioramas.storedHashes(target.access, [...contents.keys()]);
    const toUpload = [...contents].filter(([sha256]) => !held.has(sha256));
    const reserved = await reserveStorage(
      dioramas,
      location,
      toUpload.map(([sha256, content]) => ({ sha256, size: content.byteLength })),
    );
    if (reserved.outcome === "storage-full") return storageFull;
    await uploadContents(location, toUpload);
    return { outcome: "stored" as const };
  };

  const storeAndPublish = async (
    target: PublishTarget,
    newFiles: PublishFile[],
    draft?: ExpectedDraft,
  ): Promise<PublishResult> => {
    const location = targetLocation(target);
    const [manifestText, html] = await Promise.all([
      publishedText(location, newFiles, manifestPath),
      publishedText(location, newFiles, entryPath),
    ]);
    const manifest = manifestText === undefined ? undefined : parseManifest(manifestText);
    if (manifest?.outcome === "invalid") return manifest;
    /** Without a manifest, only owners reach the diorama's data. */
    const dataRules = manifest?.manifest.data?.rules ?? [];
    const { versionFiles, contents } = await hashFiles(newFiles);
    const stored = await storeContents(target, contents);
    if (stored.outcome === "invalid") return stored;
    const { metadata: page, warnings: pageWarnings } = readPageMetadata(html ?? "", versionFiles);
    const warnings = [...pageWarnings, ...appIconWarnings(manifest?.manifest.app, versionFiles)];
    if (target.kind === "create") {
      const created = await dioramas.createDiorama({
        id: target.id,
        orgId: principal.orgId,
        ownerId: principal.id,
        page,
        dataRules,
        files: versionFiles,
        copiedFrom: target.copiedFrom,
        draft,
      });
      if (created.outcome !== "created") return unpublished(created);
      return {
        outcome: "published",
        diorama: {
          ...created.diorama,
          pinned: false,
          standing: { kind: "member", userId: principal.id, sharedRoles: [] },
          ownerName: undefined,
          visibility: "private",
          hasOwnEntry: false,
        },
        files: versionFiles,
        ...writtenAndRemoved([], versionFiles),
        warnings,
        resolvedCommentIds: [],
        unarchived: false,
      };
    }
    const published = await dioramas.publishVersion(target.access, {
      baseVersionId: target.baseVersionId,
      page,
      dataRules,
      files: versionFiles,
      resolves: target.resolves,
      draft,
    });
    if (published.outcome !== "published") return unpublished(published);
    return {
      outcome: "published",
      diorama: { ...target.access.diorama, ...published.diorama },
      files: versionFiles,
      ...writtenAndRemoved(target.baseFiles, versionFiles),
      warnings,
      resolvedCommentIds: target.resolves?.threadIds ?? [],
      unarchived: published.unarchived,
    };
  };

  const reservePublish = async () => {
    const { outcome } = await dioramas.reservePublish(principal.orgId);
    return outcome === "limited" ? publishesLimited : { outcome };
  };

  const reserveValidPublish = async (newFiles: PublishFile[]) => {
    const problem = problemWithFiles(newFiles);
    return problem === undefined ? reservePublish() : invalid(problem);
  };

  const publishFiles = async (
    target: PublishTarget,
    newFiles: PublishFile[],
    draft?: ExpectedDraft,
  ) => {
    const publish = await reserveValidPublish(newFiles);
    return publish.outcome === "invalid" ? publish : storeAndPublish(target, newFiles, draft);
  };

  const publishHeldDraft = async (
    { draft, files: draftFiles }: DraftWithFiles,
    resolves: readonly string[],
  ): Promise<PublishResult> => {
    if (draft.kind === "new" && resolves.length > 0) {
      return invalid("A new diorama has no comments to resolve.");
    }
    const base =
      draft.kind === "new"
        ? {
            outcome: "creating" as const,
            target: { kind: "create" as const, id: draft.dioramaId },
          }
        : await replacing(draft.dioramaId, draft.baseVersionId, resolves);
    if (base.outcome !== "creating" && base.outcome !== "replacing") return base;
    return publishFiles(base.target, draftFiles, draft);
  };

  return {
    publishHeldDraft,
    reservePublish,
    create: async ({ files: newFiles }: { files: NewFile[] }) =>
      publishFiles({ kind: "create", id: randomUUIDv7() }, newFiles),

    publishChanges: async ({
      dioramaId,
      baseVersionId,
      resolves = [],
      ...fileChanges
    }: FileChanges & {
      dioramaId: string;
      baseVersionId: string;
      resolves?: readonly string[];
    }): Promise<PublishResult> => {
      const base = await replacing(dioramaId, baseVersionId, resolves);
      if (base.outcome !== "replacing") return base;
      const changed = await applyChanges(base.target.baseFiles, fileChanges, async (file) =>
        readText(locationOf(base.target.access.diorama), file),
      );
      return changed.outcome === "changed" ? publishFiles(base.target, changed.files) : changed;
    },

    restoreVersion: async ({
      dioramaId,
      versionId,
      baseVersionId,
    }: {
      dioramaId: string;
      versionId: string;
      baseVersionId: string;
    }): Promise<PublishResult> => {
      const base = await replacing(dioramaId, baseVersionId, []);
      if (base.outcome !== "replacing") return base;
      const { access } = base.target;
      if (versionId === access.diorama.currentVersion.id) {
        return invalid("This version is already the current version. Nothing was published.");
      }
      const versionFiles = await dioramas.listFiles(access, versionId);
      if (!versionFiles) {
        return invalid(
          `This diorama has no version ${typeId("ver", versionId)}. Nothing was published.`,
        );
      }
      return publishFiles(base.target, versionFiles);
    },

    updateDetails: async ({
      dioramaId,
      title,
      description,
      thumbnail,
    }: {
      dioramaId: string;
      title: string;
      description: string;
      thumbnail?: ThumbnailChange | undefined;
    }): Promise<PublishResult> => {
      if (thumbnail?.type === "replace" && !isJpeg(thumbnail.jpeg)) {
        return invalid("The image isn't a JPEG.");
      }
      const access = await getAllowed(dioramaId, "publish");
      if (access.outcome !== "allowed") return access;
      const baseFiles = await currentFiles(access);
      const entry = await textFileIn(locationOf(access.diorama), baseFiles, entryPath);
      if (entry.outcome !== "read") return invalid("The current version's index.html isn't text");
      const upload =
        thumbnail?.type === "replace"
          ? { path: await uploadedThumbnailPath(thumbnail.jpeg), content: thumbnail.jpeg }
          : undefined;
      const html = rewritePageDetails(entry.text, {
        title,
        description,
        imagePath: thumbnail && (upload?.path ?? ""),
      });
      const previousPath = access.diorama.currentVersion.thumbnailPath;
      const isPreviousUnused =
        thumbnail !== undefined &&
        previousPath !== undefined &&
        isUploadedThumbnail(previousPath) &&
        !html.includes(previousPath);
      return publishFiles(
        {
          kind: "replace",
          access,
          baseVersionId: access.diorama.currentVersion.id,
          baseFiles,
          resolves: undefined,
        },
        patched<PublishFile>(
          baseFiles,
          [{ path: entryPath, content: utf8.encode(html) }, ...(upload ? [upload] : [])],
          isPreviousUnused ? [previousPath] : [],
        ),
      );
    },

    duplicate: async ({
      dioramaId,
      versionId,
      details,
    }: {
      dioramaId: string;
      versionId?: string | undefined;
      details?: { title?: string | undefined; description?: string | undefined } | undefined;
    }): Promise<PublishResult> => {
      const source = await getReadable(dioramaId);
      if (!source) return notFound;
      const sourceFiles = await dioramas.listFiles(
        source,
        versionId ?? source.diorama.currentVersion.id,
      );
      if (!sourceFiles) return notFound;
      const entry = await textFileIn(locationOf(source.diorama), sourceFiles, entryPath);
      const copied =
        details === undefined || entry.outcome !== "read"
          ? sourceFiles
          : patched<PublishFile>(sourceFiles, [
              { path: entryPath, content: utf8.encode(rewritePageDetails(entry.text, details)) },
            ]);
      const id = randomUUIDv7();
      const publish = await reserveValidPublish(copied);
      if (publish.outcome === "invalid") return publish;
      const location = newLocation(id);
      const reserved = await reserveStorage(dioramas, location, sourceFiles);
      if (reserved.outcome === "storage-full") return storageFull;
      await copyContents(
        locationOf(source.diorama),
        location,
        new Set(sourceFiles.map((file) => file.sha256)),
      );
      return storeAndPublish({ kind: "create", id, copiedFrom: source }, copied);
    },
  };
};

export type PublishHeldDraft = ReturnType<typeof createPublishing>["publishHeldDraft"];
export type ReservePublish = ReturnType<typeof createPublishing>["reservePublish"];
