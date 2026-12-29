import { returnPathParam } from "../content/content-hosts.ts";
import type { TypeId } from "../type-ids.ts";

export const orgPath = (orgSlug: string) => `/org/${orgSlug}` as const;

export const orgSlugIn = (path: string) => /^\/org\/([^/?#]+)/.exec(path)?.[1];

export const isDioramaPath = (path: string) => /^\/org\/[^/?#]+\/dioramas\//.test(path);

export const deletedPath = (orgSlug: string) => `${orgPath(orgSlug)}/deleted` as const;

export const versionSuffix = (versionId: TypeId<"ver"> | undefined, dioramaPagePath?: string) => {
  const version = versionId === undefined ? "" : `/${versionId}`;
  if (dioramaPagePath === undefined) return version;
  return `${version}?${new URLSearchParams({ [returnPathParam]: dioramaPagePath }).toString()}`;
};

export const viewerPath = (
  orgSlug: string,
  dioramaId: TypeId<"dio">,
  versionId?: TypeId<"ver">,
  dioramaPagePath?: string,
) =>
  `${orgPath(orgSlug)}/dioramas/${dioramaId}${versionSuffix(versionId, dioramaPagePath)}` as const;
