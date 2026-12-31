import type {
  DioramaAccess,
  AuthorizedDiorama,
  NotFound,
  Refusal,
  Standing,
} from "../auth/authorization.ts";
import type { DioramaOwner } from "../auth/diorama-owner.ts";
import type { Principal } from "../auth/principal.ts";
import type { DioramaLocation } from "../content/file-store.ts";
import type { DataRules } from "../data/data-rules.ts";
import type { Org } from "../orgs/org-store.ts";

import type { PageMetadata } from "./page-metadata.ts";

export const contributionKinds = ["content", "data"] as const;
export type ContributionKind = (typeof contributionKinds)[number];

export type Contributor = { id: string | undefined; name: string | undefined };

export type DioramaVersion = PageMetadata & {
  id: string;
  number: number;
  createdAt: Temporal.Instant;
  contentContributors: Contributor[];
};

export type PublishedVersion = DioramaVersion & { publisher: Contributor };

export type Diorama = {
  id: string;
  orgId: string;
  orgSlug: string;
  orgKind: Org["kind"];
  owner: DioramaOwner;
  currentVersion: DioramaVersion;
  updatedAt: Temporal.Instant;
  archived: boolean;
  deletedAt: Temporal.Instant | undefined;
  /** Whether the person who asked pinned the diorama. Set only where the store knows who asked. */
  pinned?: boolean;
};

export const visibilities = ["private", "people", "everyone"] as const;
export type Visibility = (typeof visibilities)[number];

export type DioramaForMember = Diorama & {
  standing: Standing | undefined;
  ownerName: string | undefined;
  visibility: Visibility;
  hasOwnEntry: boolean;
};

export type DeletedDiorama = Diorama & { deletedAt: Temporal.Instant };

export type VersionFile = {
  path: string;
  sha256: string;
  size: number;
  contentType: string;
};

export type StoredContent = Pick<VersionFile, "sha256" | "size">;

export type StoredFile = DioramaLocation & { sha256: string };

export type DeletionLease = { id: string; files: StoredFile[] };

/** A space's audience alone doesn't put a diorama in these lists. */
export const listScopes = ["direct", "owned", "shared", "everyone"] as const;
export type ListScope = (typeof listScopes)[number];

export const lookupScopes = [...listScopes, "all"] as const;
export type LookupScope = (typeof lookupScopes)[number];

export type DioramaPageCursor = { updatedAt: Temporal.Instant; id: string };

export type ExpectedDraft = { id: string; revision: number };

type DraftRefusal = { outcome: "draft-changed" } | { outcome: "draft-gone" };

export type CreateOutcome =
  | { outcome: "created"; diorama: Diorama }
  | { outcome: "not-found" }
  | DraftRefusal;

export type PublishOutcome =
  | { outcome: "published"; diorama: Diorama; unarchived: boolean }
  | { outcome: "conflict"; currentVersionId: string }
  | Refusal
  | DraftRefusal;

export type VersionAccess<Viewed extends AuthorizedDiorama = AuthorizedDiorama> = DioramaAccess<
  "read" | "publish",
  Viewed
>;

export type ThreadsToResolve = { access: DioramaAccess<"resolve_comment">; threadIds: string[] };

/**
 * Reads that take a bare id are for `authorize` to decide on. Writes that an entry can allow check
 * the access again when they commit, so that none follows a revocation.
 */
export type DioramaStore = {
  getDiorama: (id: string, principal: Principal) => Promise<DioramaForMember | undefined>;
  getDataRules: (
    id: string,
    principal: Principal,
  ) => Promise<(AuthorizedDiorama & { dataRules: DataRules }) | undefined>;
  /** Call it after reading what they may have contributed. */
  listContributors: (access: DioramaAccess<"read" | "read_comments">) => Promise<Contributor[]>;
  /** Most recently updated first. The title or description must contain each of `terms`, ignoring letter case. */
  listVisibleTo: (
    principal: Principal,
    page: {
      limit: number;
      after?: DioramaPageCursor | undefined;
      offset?: number;
      terms: readonly string[];
      archived: boolean;
      scope: LookupScope;
    },
  ) => Promise<DioramaForMember[]>;
  /** Most recently updated first. */
  listInSpace: (
    principal: Principal,
    spaceId: string,
    page: {
      limit: number;
      after?: DioramaPageCursor | undefined;
      offset?: number;
      terms: readonly string[];
      archived: boolean;
    },
  ) => Promise<
    | { outcome: "listed"; space: { id: string; name: string }; dioramas: DioramaForMember[] }
    | NotFound
  >;
  /** Most recently pinned first. Omits archived dioramas. */
  listPinnedBy: (principal: Principal, limit: number) => Promise<DioramaForMember[]>;
  setPinned: (access: DioramaAccess<"read">, pinned: boolean) => Promise<void>;
  setArchived: (
    access: DioramaAccess<"archive">,
    archived: boolean,
  ) => Promise<{ outcome: "changed" } | Refusal>;
  getVersion: (access: VersionAccess, versionId: string) => Promise<DioramaVersion | undefined>;
  /** Newest first. With `before`, only versions with a lower number. */
  listVersions: (
    access: VersionAccess,
    page: { limit: number; before?: number | undefined },
  ) => Promise<PublishedVersion[]>;
  listFiles: (access: VersionAccess, versionId: string) => Promise<VersionFile[] | undefined>;
  storedHashes: (access: DioramaAccess<"publish">, sha256s: string[]) => Promise<Set<string>>;
  reservePublish: (orgId: string) => Promise<{ outcome: "reserved" } | { outcome: "limited" }>;
  /**
   * The cleanup deletes a reserved file after a delay if no version or draft uses it.
   * `being-deleted` can leave some files reserved, so retry them all.
   */
  tryReserveStorage: (
    location: DioramaLocation,
    contents: readonly StoredContent[],
  ) => Promise<
    { outcome: "reserved" } | { outcome: "being-deleted" } | { outcome: "storage-full" }
  >;
  createDiorama: (diorama: {
    id: string;
    orgId: string;
    ownerId: string;
    page: PageMetadata;
    dataRules: DataRules;
    files: VersionFile[];
    copiedFrom?: DioramaAccess<"read"> | undefined;
    draft?: ExpectedDraft | undefined;
  }) => Promise<CreateOutcome>;
  /** Publishes only if `baseVersionId` is still the current version. If someone who may archive it publishes, this unarchives the diorama. */
  publishVersion: (
    access: DioramaAccess<"publish">,
    version: {
      baseVersionId: string;
      page: PageMetadata;
      dataRules: DataRules;
      files: VersionFile[];
      resolves: ThreadsToResolve | undefined;
      draft?: ExpectedDraft | undefined;
    },
  ) => Promise<PublishOutcome>;
  deleteDiorama: (access: DioramaAccess<"delete">) => Promise<{ outcome: "deleted" } | Refusal>;

  /** Returns only a deleted diorama. Every other read treats a deleted diorama as missing. */
  getDeletedDiorama: (
    id: string,
    principal: Principal,
  ) => Promise<(DioramaForMember & DeletedDiorama) | undefined>;
  /** Most recently deleted first. */
  listRestorableBy: (
    principal: Principal,
    page: {
      limit: number;
      after?: Pick<DeletedDiorama, "id" | "deletedAt"> | undefined;
      offset?: number;
    },
  ) => Promise<(DioramaForMember & DeletedDiorama)[]>;
  restoreDiorama: (access: DioramaAccess<"restore">) => Promise<{ outcome: "restored" } | Refusal>;
  purgeDiorama: (access: DioramaAccess<"purge">) => Promise<{ outcome: "purged" } | Refusal>;
  /** Oldest deletion first. */
  listLongDeleted: (deletedFor: Temporal.Duration, limit: number) => Promise<DioramaLocation[]>;
  purgeLongDeleted: (
    location: DioramaLocation,
    deletedFor: Temporal.Duration,
  ) => Promise<{ outcome: "purged" } | NotFound>;
  /**
   * Atomic. Nobody can reserve a leased file until its lease ends or expires. `checked` also
   * counts files in use, and is below `limit` only when none are left.
   */
  leaseUnusedFiles: (
    reservedFor: Temporal.Duration,
    leaseFor: Temporal.Duration,
    limit: number,
  ) => Promise<{ checked: number; lease: DeletionLease }>;
  /**
   * Forgets the `deleted` files and reserves the others anew. Those stay leased until the lease
   * expires, as a deletion that failed can still take effect. Skips any that the lease has lost.
   */
  endDeletionLease: (lease: DeletionLease, deleted: readonly StoredFile[]) => Promise<void>;
  /** Purged dioramas queued for at least `queuedFor`, oldest first. Each goes to the back of the queue. */
  takeFilesToDelete: (queuedFor: Temporal.Duration, limit: number) => Promise<DioramaLocation[]>;
  releaseStorage: (dioramaId: string) => Promise<void>;
  dequeueFileDeletion: (dioramaId: string) => Promise<void>;
};
