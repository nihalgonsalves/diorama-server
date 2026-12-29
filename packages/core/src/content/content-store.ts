import type { FrameAncestors } from "@diorama-server/protocol/frame-ancestors";
import { z } from "zod";

import type { DioramaAccess, AuthorizedDiorama } from "../auth/authorization.ts";
import type { OrgUser, Principal } from "../auth/principal.ts";
import type { DataRules } from "../data/data-rules.ts";
import type { VersionFile } from "../dioramas/diorama-store.ts";

export const contentGrantHolderSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("session"), sessionIdHash: z.string().min(1) }),
  z.object({ kind: z.literal("oauth"), oauthGrantId: z.uuid() }),
]);
export type ContentGrantHolder = z.infer<typeof contentGrantHolderSchema>;

export type VersionRef = { dioramaId: string; versionId: string };
export type DraftRef = { dioramaId: string; draftId: string };

type GrantTerms = {
  heldBy: ContentGrantHolder;
  frameAncestors: FrameAncestors | undefined;
};

/**
 * Only the origins in `frameAncestors` may frame the page. The first origin is the parent. The
 * page talks only to the parent. Without `frameAncestors`, the grant is for the diorama's own
 * host, opened at top level.
 */
export type VersionGrant = { kind: "version" } & VersionRef & OrgUser & GrantTerms;

export type DraftGrant = { kind: "draft" } & DraftRef &
  OrgUser & { heldBy: ContentGrantHolder; frameAncestors?: undefined };

export type ContentGrant = VersionGrant | DraftGrant;

type TopLevelMcpTerms = {
  heldBy: Extract<ContentGrantHolder, { kind: "oauth" }>;
  frameAncestors?: undefined;
};

/**
 * Only the browser that holds the secret with the hash named in the binding can redeem it. An
 * agent's link is the exception: any browser can redeem it while its MCP grant is live.
 */
type Bootstrap<Grant> =
  | { binding: { kind: "browser"; hash: string }; grant: Grant }
  | { binding: { kind: "agent" }; grant: Grant & TopLevelMcpTerms };

export type NewContentBootstrap = Bootstrap<GrantTerms>;
export type ContentBootstrap = Bootstrap<ContentGrant>;

export type BootstrapPage =
  | { kind: "version"; access: DioramaAccess<"read">; versionId: string }
  | ({ kind: "draft" } & DraftRef & OrgUser);

export type ResolvedContentVersion = AuthorizedDiorama & {
  versionId: string;
  createdAt: Temporal.Instant;
  files: VersionFile[];
  principal: Principal;
};

export type ResolvedContentFile = AuthorizedDiorama & {
  file: VersionFile;
  principal: Principal;
};

/**
 * A live grant's view of one path. `file` is undefined where the version has no file there. Pages
 * opened at top level follow the current version, so `currentVersionId` says which version that is.
 */
export type ResolvedGrantPath = Omit<ResolvedContentFile, "file"> & {
  file: VersionFile | undefined;
  title: string | undefined;
  currentVersionId: string;
};

export type ResolvedDraftPath = {
  orgId: string;
  principal: Principal;
  file: VersionFile | undefined;
} & (
  | { kind: "new" }
  /** `diorama` is missing once it is deleted. */
  | { kind: "existing"; diorama: AuthorizedDiorama | undefined }
);

/** Data follows the rules of the diorama's current version, whichever version the grant shows. */
export type ResolvedContentData = AuthorizedDiorama & {
  principal: Principal;
  currentVersionId: string;
  dataRules: DataRules;
};

export type ContentStore = {
  saveBootstrap: (
    page: BootstrapPage,
    tokenHash: string,
    bootstrap: NewContentBootstrap,
    ttl: Temporal.Duration,
  ) => Promise<Temporal.Instant | undefined>;
  findBootstrap: (
    tokenHash: string,
  ) => Promise<{ bootstrap: ContentBootstrap; userName: string | null } | undefined>;
  /** Single-use: a token is gone once taken. */
  takeBootstrap: (tokenHash: string) => Promise<ContentBootstrap | undefined>;
  resolveFile: (grant: VersionGrant, path: string) => Promise<ResolvedGrantPath | undefined>;
  resolveData: (grant: VersionGrant) => Promise<ResolvedContentData | undefined>;
  /** Refuses once the draft or its MCP grant ends. */
  resolveDraftPath: (grant: DraftGrant, path: string) => Promise<ResolvedDraftPath | undefined>;

  /** The token lives as long as the MCP grant. */
  saveDownloadToken: (
    access: DioramaAccess<"read">,
    tokenHash: string,
    grant: { versionId: string; oauthGrantId: string },
    ttl: Temporal.Duration,
  ) => Promise<Temporal.Instant | undefined>;
  resolveDownloadTokenFile: (
    tokenHash: string,
    version: VersionRef,
    path: string,
  ) => Promise<ResolvedContentFile | undefined>;

  resolveDownloadTokenVersion: (
    tokenHash: string,
    version: VersionRef,
  ) => Promise<ResolvedContentVersion | undefined>;

  deleteExpired: () => Promise<void>;
};
