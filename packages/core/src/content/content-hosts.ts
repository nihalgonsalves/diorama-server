import { frameAncestorParam } from "@diorama-server/protocol/frame";
import type { FrameAncestors } from "@diorama-server/protocol/frame-ancestors";

import { reservedPathSegment } from "../dioramas/diorama-paths.ts";
import { idSuffix, typeId, uuidFromSuffix } from "../type-ids.ts";

import type { DraftRef, VersionRef } from "./content-store.ts";

export type ContentHost =
  | { kind: "diorama"; dioramaId: string }
  | ({ kind: "version" } & VersionRef)
  | ({ kind: "draft" } & DraftRef)
  | { kind: "embed" };

export type PageHost = Exclude<ContentHost, { kind: "embed" }>;

const versionLabel = ({ dioramaId, versionId }: VersionRef) =>
  `${idSuffix(dioramaId)}-${idSuffix(versionId)}`;

const draftLabel = ({ dioramaId, draftId }: DraftRef) =>
  `${idSuffix(dioramaId)}-${idSuffix(draftId)}-draft`;

const pageHostFromLabel = (label: string): PageHost | undefined => {
  const [diorama = "", shown, kind, ...rest] = label.split("-");
  const dioramaId = uuidFromSuffix(diorama);
  if (dioramaId === undefined || rest.length > 0) return undefined;
  if (shown === undefined) return { kind: "diorama", dioramaId };
  const shownId = uuidFromSuffix(shown);
  if (shownId === undefined) return undefined;
  if (kind === undefined) return { kind: "version", dioramaId, versionId: shownId };
  return kind === "draft" ? { kind: "draft", dioramaId, draftId: shownId } : undefined;
};

export const createContentHosts = ({
  contentUrl,
  embedUrl,
}: {
  contentUrl: URL;
  embedUrl: URL;
}) => {
  const suffix = `.${contentUrl.host}`;
  const originOf = (label: string) => `${contentUrl.protocol}//${label}${suffix}`;

  return {
    dioramaOrigin: (dioramaId: string) => originOf(idSuffix(dioramaId)),
    versionOrigin: (version: VersionRef) => originOf(versionLabel(version)),
    draftOrigin: (draft: DraftRef) => originOf(draftLabel(draft)),
    embedOrigin: embedUrl.origin,
    anyDioramaOrigin: `${contentUrl.protocol}//*${suffix}`,

    hostFrom: (host: string | undefined): ContentHost | undefined => {
      const lowerHost = host?.toLowerCase();
      if (lowerHost === embedUrl.host) return { kind: "embed" };
      if (lowerHost?.endsWith(suffix) !== true) return undefined;
      return pageHostFromLabel(lowerHost.slice(0, -suffix.length));
    },
  };
};

export const contentEndpoints = {
  // Views cached by hosts outlive deploys, so the steps they take are versioned.
  begin: `/${reservedPathSegment}/v1/begin`,
  bootstrap: `/${reservedPathSegment}/v1/bootstrap`,
  start: `/${reservedPathSegment}/v1/start`,
  /** Pages never name it. The content host adds it to every page. */
  runtime: `/${reservedPathSegment}/runtime.v1.js`,
  /** Pages never name it. The content host adds it to every page. */
  theme: `/${reservedPathSegment}/theme.v1.css`,
  webAppManifest: `/${reservedPathSegment}/manifest.webmanifest`,
  installManifest: `/${reservedPathSegment}/v1/install.webmanifest`,
  /** For download tokens only. It returns the version's files as an uncompressed tar archive. */
  archive: `/${reservedPathSegment}/archive.tar`,
  frame: `/${reservedPathSegment}/frame/v1`,
};

/** Nearest first. `begin` posts its binding to the nearest ancestor. */
export const withFrameAncestors = (path: string, ancestors: FrameAncestors) => {
  const query = new URLSearchParams(ancestors.map((origin) => [frameAncestorParam, origin]));
  return `${path}${path.includes("?") ? "&" : "?"}${query.toString()}`;
};

export const returnPathParam = "path";

export const bootstrapUrl = (
  origin: string,
  token: string,
  pathAfterSignIn: string | undefined,
) => {
  const url = new URL(contentEndpoints.bootstrap, origin);
  url.searchParams.set("token", token);
  if (pathAfterSignIn !== undefined) url.searchParams.set(returnPathParam, pathAfterSignIn);
  return url.href;
};

export const installManifestUrl = (origin: string, token: string) => {
  const url = new URL(contentEndpoints.installManifest, origin);
  url.searchParams.set("token", token);
  return url.href;
};

/** The content server does not know a diorama's org, so these paths name none. */
export const openPath = (dioramaId: string) => `/open/${typeId("dio", dioramaId)}`;
export const openRoute = "/open/:dioramaId";
export const openVersionPath = ({ dioramaId, versionId }: VersionRef) =>
  `${openPath(dioramaId)}/${typeId("ver", versionId)}`;
export const openVersionRoute = `${openRoute}/:versionId` as const;
export const openDraftPath = ({ dioramaId, draftId }: DraftRef) =>
  `${openPath(dioramaId)}/drafts/${typeId("dft", draftId)}`;
export const openDraftRoute = `${openRoute}/drafts/:draftId` as const;
export const bindingHashParam = "binding";
