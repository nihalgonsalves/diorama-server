import type { FrameAncestors } from "@diorama-server/protocol/frame-ancestors";

import { type DioramaAccess, type AuthorizedDiorama, authorize } from "../auth/authorization.ts";
import { orgUserOf, type Principal } from "../auth/principal.ts";
import { generateSecret, hashSecret } from "../crypto/secrets.ts";
import { generateToken, isToken } from "../crypto/tokens.ts";
import type { DataAccess } from "../data/data-rules.ts";
import { entryFile } from "../dioramas/diorama-paths.ts";
import type { DioramaStore, VersionFile } from "../dioramas/diorama-store.ts";
import { displayTitle } from "../dioramas/page-metadata.ts";

import type { PageHost } from "./content-hosts.ts";
import type {
  ContentGrant,
  ContentGrantHolder,
  ContentStore,
  DraftGrant,
  DraftRef,
  NewContentBootstrap,
  ResolvedDraftPath,
  VersionGrant,
  VersionRef,
} from "./content-store.ts";
import type { ByteRange, FileStore } from "./file-store.ts";
import { storedVersionArchive } from "./version-archive.ts";

export const contentLifetimes = {
  bootstrap: Temporal.Duration.from({ minutes: 2 }),
  binding: Temporal.Duration.from({ minutes: 5 }),
  grant: Temporal.Duration.from({ hours: 12 }),
  grantBeforeRenewal: Temporal.Duration.from({ hours: 1 }),
  agentGrant: Temporal.Duration.from({ minutes: 15 }),
  download: Temporal.Duration.from({ minutes: 15 }),
};

const newTokenFor = ({ binding }: NewContentBootstrap) =>
  binding.kind === "agent" ? generateToken("browserLink") : generateSecret();

/** The author sees their draft while they could still publish it. */
const allowedToPreview = (draft: ResolvedDraftPath | undefined) =>
  draft?.kind === "new" ||
  (draft?.kind === "existing" &&
    authorize(draft.principal, "publish", draft.diorama).outcome === "allowed")
    ? draft
    : undefined;

export const createContentAccess = ({
  dioramas,
  content,
}: {
  dioramas: DioramaStore;
  content: ContentStore;
}) => {
  /** The store checks that the version belongs to the diorama. */
  const mint = async (
    principal: Principal,
    token: string,
    { dioramaId, versionId }: { dioramaId: string; versionId?: string },
  ) => {
    const diorama = await dioramas.getDiorama(dioramaId, principal);
    const access = authorize(principal, "read", diorama);
    if (access.outcome !== "allowed") return undefined;
    return {
      access,
      tokenHash: hashSecret(token),
      version: {
        dioramaId: access.dioramaId,
        versionId: versionId ?? access.diorama.currentVersion.id,
      },
    };
  };

  /** The browser's binding comes from the content host, which gave the browser its secret. */
  const begin = async (
    principal: Principal,
    version: { dioramaId: string; versionId?: string },
    bootstrap: NewContentBootstrap,
  ) => {
    const token = newTokenFor(bootstrap);
    const minted = await mint(principal, token, version);
    if (!minted) return undefined;
    const expiresAt = await content.saveBootstrap(
      { kind: "version", access: minted.access, versionId: minted.version.versionId },
      minted.tokenHash,
      bootstrap,
      contentLifetimes.bootstrap,
    );
    return (
      expiresAt && {
        token,
        title: displayTitle(minted.access.diorama.currentVersion),
        version: minted.version,
        expiresAt,
      }
    );
  };

  const beginDraft = async (
    principal: Principal,
    { dioramaId, draftId }: DraftRef,
    bootstrap: NewContentBootstrap,
  ) => {
    const page = { kind: "draft" as const, ...orgUserOf(principal), dioramaId, draftId };
    const draft = await content.resolveDraftPath(
      { ...page, heldBy: bootstrap.grant.heldBy },
      entryFile,
    );
    if (!allowedToPreview(draft)) return undefined;
    const token = newTokenFor(bootstrap);
    const expiresAt = await content.saveBootstrap(
      page,
      hashSecret(token),
      bootstrap,
      contentLifetimes.bootstrap,
    );
    return expiresAt && { token, expiresAt };
  };

  return {
    beginViewing: async (
      principal: Principal,
      {
        heldBy,
        frameAncestors,
        bindingHash,
        ...version
      }: VersionRef & {
        heldBy: ContentGrantHolder;
        frameAncestors: FrameAncestors;
        bindingHash: string;
      },
    ) =>
      begin(principal, version, {
        binding: { kind: "browser", hash: bindingHash },
        grant: { heldBy, frameAncestors },
      }),

    /** For the diorama's own host at top level. Only its own pages may frame that host. The grant shows the current version. */
    beginOpening: async (
      principal: Principal,
      {
        dioramaId,
        heldBy,
        bindingHash,
      }: { dioramaId: string; heldBy: ContentGrantHolder; bindingHash: string },
    ) =>
      begin(
        principal,
        { dioramaId },
        {
          binding: { kind: "browser", hash: bindingHash },
          grant: { heldBy, frameAncestors: undefined },
        },
      ),

    /** Any browser can redeem the token. The token goes only to the agent that asked, for the agent's own browser. */
    beginAgentOpening: async (
      principal: Principal,
      { dioramaId, oauthGrantId }: { dioramaId: string; oauthGrantId: string },
    ) =>
      begin(
        principal,
        { dioramaId },
        {
          binding: { kind: "agent" },
          grant: { heldBy: { kind: "oauth", oauthGrantId }, frameAncestors: undefined },
        },
      ),

    beginOpeningDraft: async (
      principal: Principal,
      {
        heldBy,
        bindingHash,
        ...draft
      }: DraftRef & { heldBy: ContentGrantHolder; bindingHash: string },
    ) =>
      beginDraft(principal, draft, {
        binding: { kind: "browser", hash: bindingHash },
        grant: { heldBy, frameAncestors: undefined },
      }),

    beginAgentOpeningDraft: async (
      principal: Principal,
      { oauthGrantId, ...draft }: DraftRef & { oauthGrantId: string },
    ) =>
      beginDraft(principal, draft, {
        binding: { kind: "agent" },
        grant: { heldBy: { kind: "oauth", oauthGrantId }, frameAncestors: undefined },
      }),

    /** A bearer token for the version's files on its host. It works while the token and the MCP grant are live. */
    createDownloadToken: async (
      principal: Principal,
      { oauthGrantId, ...version }: VersionRef & { oauthGrantId: string },
    ) => {
      const token = generateToken("download");
      const minted = await mint(principal, token, version);
      if (!minted) return undefined;
      const expiresAt = await content.saveDownloadToken(
        minted.access,
        minted.tokenHash,
        { versionId: minted.version.versionId, oauthGrantId },
        contentLifetimes.download,
      );
      return expiresAt && { token, version: minted.version, expiresAt };
    },
  };
};

export type ContentAccess = ReturnType<typeof createContentAccess>;

/** A framed grant is for its version's host. A top-level grant is for the diorama's own host, or for a draft's. */
export const grantIsFor = (grant: ContentGrant, host: PageHost) => {
  if (grant.dioramaId !== host.dioramaId) return false;
  if (grant.kind === "draft") return host.kind === "draft" && grant.draftId === host.draftId;
  return host.kind === "version"
    ? grant.versionId === host.versionId && grant.frameAncestors !== undefined
    : host.kind === "diorama" && grant.frameAncestors === undefined;
};

const allowedToRead = <Resolved extends AuthorizedDiorama & { principal: Principal }>(
  resolved: Resolved | undefined,
) => {
  const access = resolved && authorize(resolved.principal, "read", resolved);
  return access?.outcome === "allowed" ? access : undefined;
};

/** Each grant is bound to one host. Every read checks the grant again. */
export const createContentReader = ({
  content,
  files,
}: {
  content: ContentStore;
  files: FileStore;
}) => {
  const servedFrom = (orgId: string, dioramaId: string, file: VersionFile) => ({
    file,
    openBody: async (range?: ByteRange) => files.inOrg(orgId).stream(dioramaId, file.sha256, range),
  });
  const served = (access: DioramaAccess<"read">, file: VersionFile) =>
    servedFrom(access.diorama.orgId, access.dioramaId, file);

  const resolveVersion = async (grant: VersionGrant, path: string) => {
    const access = allowedToRead(await content.resolveFile(grant, path));
    if (!access) return undefined;
    const { file, currentVersionId } = access.diorama;
    return { currentVersionId, served: file && served(access, file) };
  };

  const resolveDraft = async (grant: DraftGrant, path: string) => {
    const draft = allowedToPreview(await content.resolveDraftPath(grant, path));
    return (
      draft && {
        currentVersionId: undefined,
        served: draft.file && servedFrom(draft.orgId, grant.dioramaId, draft.file),
      }
    );
  };

  return {
    findAgentLink: async (token: string, host: PageHost) => {
      if (!isToken("browserLink", token)) return undefined;
      const found = await content.findBootstrap(hashSecret(token));
      return found?.bootstrap.binding.kind === "agent" && grantIsFor(found.bootstrap.grant, host)
        ? { userId: found.bootstrap.grant.userId, userName: found.userName }
        : undefined;
    },

    /** Any browser can redeem the token, so the caller decides if the person must agree first. */
    redeemAgentLink: async (token: string, host: PageHost) => {
      if (!isToken("browserLink", token)) return undefined;
      const bootstrap = await content.takeBootstrap(hashSecret(token));
      return bootstrap?.binding.kind === "agent" && grantIsFor(bootstrap.grant, host)
        ? { grant: bootstrap.grant, lifetime: contentLifetimes.agentGrant }
        : undefined;
    },

    /** Only the browser that holds the binding secret of the token can redeem the token. */
    exchangeBootstrap: async (
      token: string,
      host: PageHost,
      bindingSecretFor: (bindingHash: string) => string | undefined,
    ) => {
      if (isToken("browserLink", token)) return undefined;
      const bootstrap = await content.takeBootstrap(hashSecret(token));
      if (bootstrap?.binding.kind !== "browser" || !grantIsFor(bootstrap.grant, host)) {
        return undefined;
      }
      const bindingSecret = bindingSecretFor(bootstrap.binding.hash);
      if (bindingSecret === undefined) return undefined;
      return bootstrap.binding.hash === hashSecret(bindingSecret)
        ? { grant: bootstrap.grant, lifetime: contentLifetimes.grant }
        : undefined;
    },

    /** The caller reads the body separately, so conditional and HEAD requests skip object storage. */
    resolve: async (grant: ContentGrant, host: PageHost, path: string) => {
      if (!grantIsFor(grant, host)) return undefined;
      return grant.kind === "draft" ? resolveDraft(grant, path) : resolveVersion(grant, path);
    },

    currentVersionId: async (grant: ContentGrant, host: PageHost) => {
      if (grant.kind === "draft" || !grantIsFor(grant, host)) return undefined;
      return allowedToRead(await content.resolveData(grant))?.diorama.currentVersionId;
    },

    dataAccess: async (grant: ContentGrant, host: PageHost): Promise<DataAccess | undefined> => {
      if (grant.kind === "draft" || !grantIsFor(grant, host)) return undefined;
      return allowedToRead(await content.resolveData(grant));
    },

    resolveDownloadToken: async (token: string, host: VersionRef, path: string) => {
      const access = allowedToRead(
        await content.resolveDownloadTokenFile(hashSecret(token), host, path),
      );
      return access && served(access, access.diorama.file);
    },

    resolveDownloadArchive: async (token: string, host: VersionRef) => {
      const access = allowedToRead(
        await content.resolveDownloadTokenVersion(hashSecret(token), host),
      );
      if (!access) return undefined;
      const { versionId, files: versionFiles, createdAt } = access.diorama;
      return {
        versionId,
        ...storedVersionArchive(
          files.inOrg(access.diorama.orgId),
          access.dioramaId,
          versionFiles,
          createdAt,
        ),
      };
    },
  };
};

export type ContentReader = ReturnType<typeof createContentReader>;
