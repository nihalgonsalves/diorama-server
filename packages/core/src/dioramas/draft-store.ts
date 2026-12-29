import type { OrgUser, Principal } from "../auth/principal.ts";

import type { VersionFile } from "./diorama-store.ts";

export type DraftHolder = OrgUser & { oauthGrantId: string };

type DraftFields = DraftHolder & {
  id: string;
  dioramaId: string;
  revision: number;
  expiresAt: Temporal.Instant;
};

export type Draft = DraftFields & ({ kind: "new" } | { kind: "existing"; baseVersionId: string });

export type DraftForUpload = Draft & { tokenHash: string };

export type DraftWithFiles = { draft: Draft; files: VersionFile[] };

export type UploadToken = { hash: string; ttl: Temporal.Duration };

export type DraftWithToken = DraftWithFiles & { tokenExpiresAt: Temporal.Instant };

export type DraftFileChanges = {
  files?: readonly VersionFile[];
  remove?: readonly string[];
};

type ChangedDraft = { outcome: "changed"; revision: number; expiresAt: Temporal.Instant };

export type DraftChangeOutcome =
  | ChangedDraft
  | { outcome: "gone" }
  | { outcome: "missing-file"; path: string }
  | { outcome: "invalid"; message: string };

export type DraftStore = {
  createDraft: (
    draft: DraftHolder & {
      id: string;
      dioramaId: string;
      /** `undefined` reserves `dioramaId` for a new diorama. */
      baseVersionId: string | undefined;
      empty: boolean;
    },
    ttl: Temporal.Duration,
    token: UploadToken,
  ) => Promise<DraftWithToken>;
  renewToken: (
    id: string,
    holder: DraftHolder,
    token: UploadToken,
  ) => Promise<{ tokenExpiresAt: Temporal.Instant } | undefined>;
  resolveToken: (
    tokenHash: string,
  ) => Promise<{ draft: DraftForUpload; principal: Principal } | undefined>;
  /** Reads the files as they are at the returned draft's revision. */
  getDraft: (id: string, holder: DraftHolder) => Promise<DraftWithFiles | undefined>;
  getFile: (draftId: string, path: string) => Promise<VersionFile | undefined>;
  listFiles: (draftId: string) => Promise<VersionFile[]>;
  /**
   * Makes all the changes or none, while the draft's upload token is still valid. One change runs
   * at a time: `problemWith` gets the complete list that this one leaves. A change raises the
   * revision, and the draft then expires after `ttl`.
   */
  changeFiles: (
    draft: DraftForUpload,
    changes: DraftFileChanges,
    ttl: Temporal.Duration,
    problemWith: (files: readonly VersionFile[]) => string | undefined,
  ) => Promise<DraftChangeOutcome>;
  changeFilesAt: (
    draft: Draft,
    changes: DraftFileChanges,
    ttl: Temporal.Duration,
  ) => Promise<ChangedDraft | { outcome: "draft-gone" } | { outcome: "draft-changed" }>;
  reserveBytes: (
    draftId: string,
    bytes: number,
    limit: number,
  ) => Promise<{ outcome: "reserved" | "full" | "gone" }>;
  releaseBytes: (draftId: string, bytes: number) => Promise<void>;
  deleteExpired: () => Promise<void>;
};
