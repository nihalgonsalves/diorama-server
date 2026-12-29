import { notFound } from "../../auth/authorization.ts";
import type { Role } from "../../auth/roles.ts";
import type { ChangeFeed } from "../../changes/change-feed.ts";
import { watchChanges } from "../../changes/watch.ts";
import { type FileStore, locationOf, streamStored } from "../../content/file-store.ts";
import { storedVersionArchive } from "../../content/version-archive.ts";
import type { DioramaStore, DioramaVersion } from "../diorama-store.ts";
import { displayTitle } from "../page-metadata.ts";

import type { AccessLookup } from "./access-lookup.ts";
import type { StoredFiles } from "./stored-files.ts";

const maxListedVersions = 50;

export const createReading = ({
  dioramas,
  files,
  changes,
  accessLookup: { getReadable, currentFiles },
  storedFiles: { textFileIn },
}: {
  dioramas: DioramaStore;
  files: FileStore;
  changes: ChangeFeed;
  accessLookup: AccessLookup;
  storedFiles: StoredFiles;
}) => {
  const open = async (id: string, versionId?: string) => {
    const access = await getReadable(id);
    if (!access) return undefined;
    const { diorama } = access;
    const viewed = versionId ?? diorama.currentVersion.id;
    const [version, versionFiles] = await Promise.all([
      viewed === diorama.currentVersion.id
        ? diorama.currentVersion
        : dioramas.getVersion(access, viewed),
      dioramas.listFiles(access, viewed),
    ]);
    return version && versionFiles && { diorama, version, files: versionFiles };
  };

  /** Newest versions first. */
  const view = async (id: string, versionId?: string) => {
    const access = await getReadable(id);
    if (!access) return undefined;
    const { diorama } = access;
    const viewed = versionId ?? diorama.currentVersion.id;
    const versions = await dioramas.listVersions(access, { limit: maxListedVersions });
    const version =
      versions.find((candidate) => candidate.id === viewed) ??
      (await dioramas.getVersion(access, viewed));
    return version && { diorama, role: access.role, version, versions };
  };

  return {
    get: async (id: string) => (await getReadable(id))?.diorama,

    open,

    view,

    readTextFile: async (dioramaId: string, path: string) => {
      const access = await getReadable(dioramaId);
      if (!access) return notFound;
      const { diorama } = access;
      return {
        ...(await textFileIn(locationOf(diorama), await currentFiles(access), path)),
        diorama,
      };
    },

    versionHistory: async (
      id: string,
      { before, limit }: { before?: number | undefined; limit: number },
    ) => {
      const access = await getReadable(id);
      if (!access) return notFound;
      const page = await dioramas.listVersions(access, { limit: limit + 1, before });
      const versions = page.slice(0, limit);
      return {
        outcome: "listed" as const,
        diorama: access.diorama,
        versions,
        nextBefore: page.length > limit ? versions.at(-1)?.number : undefined,
      };
    },

    pageContributors: async (id: string) => {
      const access = await getReadable(id);
      return access && dioramas.listContributors(access);
    },

    /** `undefined` once the diorama can no longer be read. The caller closes the watch. */
    watchVersions: (
      id: string,
      {
        onVersions,
        onError,
      }: {
        onVersions: (viewed: { role: Role; versions: DioramaVersion[] } | undefined) => void;
        onError: (error: unknown) => void;
      },
    ) =>
      watchChanges({
        changes,
        dioramaId: id,
        topic: "versions",
        followsAccess: true,
        refresh: async () => {
          onVersions(await view(id));
        },
        onError,
      }),

    /** The thumbnail of `versionId` while that version is current. Listings show only these thumbnails. */
    thumbnail: async (id: string, versionId: string) => {
      const access = await getReadable(id);
      const path = access?.diorama.currentVersion.thumbnailPath;
      if (access?.diorama.currentVersion.id !== versionId || path === undefined) return undefined;
      const file = (await currentFiles(access)).find((candidate) => candidate.path === path);
      return (
        file && {
          file,
          stream: async () => streamStored(files, locationOf(access.diorama), file.sha256),
        }
      );
    },

    archive: async (id: string, versionId: string) => {
      const opened = await open(id, versionId);
      if (!opened) return undefined;
      const { diorama, version } = opened;
      return {
        orgSlug: diorama.orgSlug,
        title: displayTitle(version),
        ...storedVersionArchive(files, locationOf(diorama), opened.files, version.createdAt),
      };
    },
  };
};
