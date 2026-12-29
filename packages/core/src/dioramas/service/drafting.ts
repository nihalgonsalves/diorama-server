import { randomUUIDv7 } from "node:crypto";

import { notFound, type Refusal } from "../../auth/authorization.ts";
import { orgUserOf, type Principal } from "../../auth/principal.ts";
import { createConcurrencyLimiter, createConcurrencyQueue } from "../../concurrency.ts";
import { type OrgFileStore, streamStored } from "../../content/file-store.ts";
import { hashSecret } from "../../crypto/secrets.ts";
import { generateToken } from "../../crypto/tokens.ts";
import { dioramaLimits } from "../diorama-limits.ts";
import type { DioramaForMember, DioramaStore, VersionFile } from "../diorama-store.ts";
import { readWholeArchive } from "../draft-archive.ts";
import type {
  Draft,
  DraftFileChanges,
  DraftForUpload,
  DraftHolder,
  DraftStore,
  DraftWithFiles,
} from "../draft-store.ts";
import { applyChanges, type FileChanges, patched } from "../file-changes.ts";
import { reserveStorage } from "../storage-reservations.ts";
import {
  compareFiles,
  hashFiles,
  problemWithLimits,
  versionFile,
  writtenAndRemoved,
} from "../version-files.ts";

import type { AccessLookup } from "./access-lookup.ts";
import { draftGone, type Invalid, invalid, type PublishFailure, storageFull } from "./outcomes.ts";
import type { PublishHeldDraft, ReservePublish, PublishResult } from "./publishing.ts";
import type { StoredFiles } from "./stored-files.ts";

export const uploadTokenLifetime = Temporal.Duration.from({ minutes: 15 });
export const draftLifetime = Temporal.Duration.from({ days: 7 });

/** An archive is held in memory while it is read. */
const maxOpenArchivesPerPerson = 2;

const draftChangedDuringEdit =
  "The draft changed during this edit. Nothing was changed. Call edit_draft again to edit the draft as it is now.";

export type StreamedFile = {
  path: string;
  sha256: string;
  size: number;
  body: ReadableStream<Uint8Array>;
};

type DraftEditResult =
  | (DraftWithFiles & {
      outcome: "edited";
      diorama: DioramaForMember | undefined;
      changedPaths: string[];
      removedPaths: string[];
    })
  | Refusal
  | Invalid;

export type DraftBaseMoved = {
  outcome: "base-moved";
  diorama: DioramaForMember;
  baseVersionId: string;
  currentVersionId: string;
  changedPaths: string[];
  addedPaths: string[];
  removedPaths: string[];
};

const draftFull = invalid(
  `This draft received ${dioramaLimits.maxDraftBytes} bytes, its limit. Nothing was changed. Publish it, or start a new one with start_draft.`,
);

const digestMismatch = invalid("The file's content doesn't match its SHA-256. Nothing was stored.");

const receivedBytes = (
  held: readonly VersionFile[],
  contents: ReadonlyMap<string, Uint8Array<ArrayBuffer>>,
) => {
  const heldHashes = new Set(held.map((file) => file.sha256));
  return [...contents]
    .filter(([sha256]) => !heldHashes.has(sha256))
    .reduce((total, [, content]) => total + content.byteLength, 0);
};

const newUploadToken = () => {
  const token = generateToken("upload");
  return { token, stored: { hash: hashSecret(token), ttl: uploadTokenLifetime } };
};

export const createDrafting = (drafts: DraftStore) => {
  const openArchives = createConcurrencyLimiter(maxOpenArchivesPerPerson);
  const draftEdits = createConcurrencyQueue(1);

  const changeDraft = async (draft: DraftForUpload, fileChanges: DraftFileChanges) => {
    const changed = await drafts.changeFiles(draft, fileChanges, draftLifetime, problemWithLimits);
    return changed.outcome === "gone" ? notFound : changed;
  };

  return ({
    principal,
    dioramas,
    files,
    accessLookup: { getAllowed, getReadable },
    storedFiles: { readText, textFileIn, uploadContents },
    publishHeldDraft,
    reservePublish,
  }: {
    principal: Principal;
    dioramas: DioramaStore;
    files: OrgFileStore;
    accessLookup: AccessLookup;
    storedFiles: StoredFiles;
    publishHeldDraft: PublishHeldDraft;
    reservePublish: ReservePublish;
  }) => {
    const holderOf = (oauthGrantId: string): DraftHolder => ({
      ...orgUserOf(principal),
      oauthGrantId,
    });

    /**
     * `store` runs even for content that the draft already holds: another request can remove it from
     * the draft meanwhile, and the cleanup can then delete it.
     */
    const addToDraft = async <Changed extends { outcome: string }>(
      draft: Draft,
      added: readonly VersionFile[],
      received: number,
      store: () => Promise<{ outcome: "stored" | "mismatch" }>,
      change: () => Promise<Changed>,
    ) => {
      const reserved = await drafts.reserveBytes(draft.id, received, dioramaLimits.maxDraftBytes);
      if (reserved.outcome === "gone") return notFound;
      if (reserved.outcome === "full") return draftFull;
      let isAdded = false;
      try {
        const storage = await reserveStorage(dioramas, principal.orgId, draft.dioramaId, added);
        if (storage.outcome === "storage-full") return storageFull;
        const stored = await store();
        if (stored.outcome === "mismatch") return digestMismatch;
        const changed = await change();
        isAdded = changed.outcome === "changed";
        return changed;
      } finally {
        if (!isAdded) await drafts.releaseBytes(draft.id, received);
      }
    };

    const writableBy = async (draft: Draft) => {
      if (draft.kind === "new") return { outcome: "writable" as const, diorama: undefined };
      const access = await getAllowed(draft.dioramaId, "publish");
      return access.outcome === "allowed"
        ? { outcome: "writable" as const, diorama: access.diorama }
        : access;
    };

    const baseMoved = async (
      dioramaId: string,
      baseVersionId: string,
      conflict: { currentVersionId: string },
    ): Promise<DraftBaseMoved | PublishFailure> => {
      const access = await getReadable(dioramaId);
      const [baseFiles, latestFiles] = access
        ? await Promise.all([
            dioramas.listFiles(access, baseVersionId),
            dioramas.listFiles(access, conflict.currentVersionId),
          ])
        : [];
      if (!access || !baseFiles || !latestFiles) return { outcome: "conflict", ...conflict };
      return {
        outcome: "base-moved",
        diorama: access.diorama,
        baseVersionId,
        currentVersionId: conflict.currentVersionId,
        ...compareFiles(baseFiles, latestFiles),
      };
    };

    const heldDraft = async (oauthGrantId: string, draftId: string) => {
      const held = await drafts.getDraft(draftId, holderOf(oauthGrantId));
      if (!held) return invalid(draftGone);
      const writable = await writableBy(held.draft);
      return writable.outcome === "writable"
        ? { outcome: "held" as const, ...held, diorama: writable.diorama }
        : writable;
    };

    const editHeldDraft = async (
      oauthGrantId: string,
      draftId: string,
      fileChanges: FileChanges,
    ): Promise<DraftEditResult> => {
      const held = await heldDraft(oauthGrantId, draftId);
      if (held.outcome !== "held") return held;
      const { draft, diorama } = held;
      const applied = await applyChanges(held.files, fileChanges, async (file) =>
        readText(draft.dioramaId, file),
      );
      if (applied.outcome === "invalid") return applied;
      const { versionFiles, contents } = await hashFiles(applied.files);
      const problem = problemWithLimits(versionFiles);
      if (problem !== undefined) return invalid(`${problem}. Nothing was changed.`);
      const added = versionFiles.filter((file) => contents.has(file.sha256));
      const fromHeld = writtenAndRemoved(held.files, versionFiles);
      const changed = await addToDraft(
        draft,
        added,
        receivedBytes(held.files, contents),
        async () => uploadContents(draft.dioramaId, contents),
        async () =>
          drafts.changeFilesAt(
            draft,
            { files: added, remove: fromHeld.removedPaths },
            draftLifetime,
          ),
      );
      if (changed.outcome === "invalid") return changed;
      if (changed.outcome === "draft-changed") return invalid(draftChangedDuringEdit);
      if (changed.outcome !== "changed") return invalid(draftGone);
      return {
        outcome: "edited",
        draft: { ...draft, revision: changed.revision, expiresAt: changed.expiresAt },
        diorama,
        files: versionFiles,
        ...fromHeld,
      };
    };

    const filesIfWritable = async (draft: Draft) => {
      const [writable, draftFiles] = await Promise.all([
        writableBy(draft),
        drafts.listFiles(draft.id),
      ]);
      return writable.outcome === "writable"
        ? { outcome: "writable" as const, files: draftFiles }
        : writable;
    };

    return {
      startDraft: async ({
        oauthGrantId,
        dioramaId,
        empty,
      }: {
        oauthGrantId: string;
        dioramaId?: string | undefined;
        empty: boolean;
      }) => {
        const existing =
          dioramaId === undefined ? undefined : await getAllowed(dioramaId, "publish");
        if (existing && existing.outcome !== "allowed") return existing;
        const publish = await reservePublish();
        if (publish.outcome === "invalid") return publish;
        const { token, stored } = newUploadToken();
        const started = await drafts.createDraft(
          {
            id: randomUUIDv7(),
            ...holderOf(oauthGrantId),
            dioramaId: existing?.dioramaId ?? randomUUIDv7(),
            baseVersionId: existing?.diorama.currentVersion.id,
            empty,
          },
          draftLifetime,
          stored,
        );
        return {
          outcome: "started" as const,
          ...started,
          token,
          diorama: existing?.diorama,
        };
      },

      renewUploadToken: async ({
        oauthGrantId,
        draftId,
      }: {
        oauthGrantId: string;
        draftId: string;
      }) => {
        const held = await heldDraft(oauthGrantId, draftId);
        if (held.outcome !== "held") return held;
        const { token, stored } = newUploadToken();
        const renewed = await drafts.renewToken(draftId, holderOf(oauthGrantId), stored);
        if (!renewed) return invalid(draftGone);
        return {
          ...held,
          outcome: "started" as const,
          tokenExpiresAt: renewed.tokenExpiresAt,
          token,
        };
      },

      editDraft: async ({
        oauthGrantId,
        draftId,
        ...fileChanges
      }: FileChanges & { oauthGrantId: string; draftId: string }) =>
        draftEdits.run(`${oauthGrantId}:${draftId}`, async () =>
          editHeldDraft(oauthGrantId, draftId, fileChanges),
        ),

      getDraft: async ({ oauthGrantId, draftId }: { oauthGrantId: string; draftId: string }) =>
        heldDraft(oauthGrantId, draftId),

      readDraftTextFile: async ({
        oauthGrantId,
        draftId,
        path,
      }: {
        oauthGrantId: string;
        draftId: string;
        path: string;
      }) => {
        const held = await heldDraft(oauthGrantId, draftId);
        if (held.outcome !== "held") return held;
        const { draft, diorama } = held;
        return { ...(await textFileIn(draft.dioramaId, held.files, path)), draft, diorama };
      },

      /** The storage layer refuses a body that does not match `sha256`. */
      putDraftFile: async (draft: DraftForUpload, streamed: StreamedFile) => {
        const { path, sha256, size } = streamed;
        const writable = await filesIfWritable(draft);
        if (writable.outcome !== "writable") return writable;
        const file = versionFile({ path, sha256, size });
        const problem = problemWithLimits(patched(writable.files, [file]));
        if (problem !== undefined) return invalid(problem);
        const received = writable.files.some((held) => held.sha256 === sha256) ? 0 : size;
        const changed = await addToDraft(
          draft,
          [file],
          received,
          async () => files.putStream(draft.dioramaId, sha256, streamed.body, size),
          async () => changeDraft(draft, { files: [file] }),
        );
        return changed.outcome === "changed" ? { outcome: "stored" as const, file } : changed;
      },

      /** Stores every file or none. */
      putDraftArchive: async (draft: DraftForUpload, archive: ReadableStream<Uint8Array>) => {
        const writable = await filesIfWritable(draft);
        if (writable.outcome !== "writable") return writable;
        await using slot = await openArchives.acquire(principal.id);
        if (slot.outcome === "at-capacity") return { outcome: "at-capacity" as const };
        const read = await readWholeArchive(archive);
        if (read.outcome !== "read") return read;
        const { versionFiles: archivedFiles, contents } = await hashFiles(read.files);
        const problem = problemWithLimits(patched(writable.files, archivedFiles));
        if (problem !== undefined) return invalid(problem);
        const changed = await addToDraft(
          draft,
          archivedFiles,
          receivedBytes(writable.files, contents),
          async () => uploadContents(draft.dioramaId, contents),
          async () => changeDraft(draft, { files: archivedFiles }),
        );
        return changed.outcome === "changed"
          ? { outcome: "stored" as const, files: archivedFiles }
          : changed;
      },

      readDraftFile: async (draft: Draft, path: string) => {
        const [writable, file] = await Promise.all([
          writableBy(draft),
          drafts.getFile(draft.id, path),
        ]);
        if (writable.outcome !== "writable") return writable;
        if (!file) return { outcome: "missing-file" as const };
        const stream = await streamStored(files, draft.dioramaId, file.sha256);
        return { outcome: "read" as const, file, stream };
      },

      removeDraftFile: async (draft: DraftForUpload, path: string) => {
        const writable = await writableBy(draft);
        if (writable.outcome !== "writable") return writable;
        return changeDraft(draft, { remove: [path] });
      },

      publishDraft: async ({
        oauthGrantId,
        draftId,
        resolves = [],
      }: {
        oauthGrantId: string;
        draftId: string;
        resolves?: readonly string[];
      }): Promise<PublishResult | DraftBaseMoved> => {
        const held = await drafts.getDraft(draftId, holderOf(oauthGrantId));
        if (!held) return invalid(draftGone);
        const published = await publishHeldDraft(held, resolves);
        const { draft } = held;
        if (published.outcome !== "conflict" || draft.kind === "new") return published;
        return baseMoved(draft.dioramaId, draft.baseVersionId, published);
      },
    };
  };
};
