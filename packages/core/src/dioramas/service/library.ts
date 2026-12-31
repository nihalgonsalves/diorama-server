import { authorize, notFound } from "../../auth/authorization.ts";
import type { DioramaAction } from "../../auth/diorama-actions.ts";
import type { Principal } from "../../auth/principal.ts";
import type { ChangeFeed } from "../../changes/change-feed.ts";
import { accessRecheckInterval, watchChanges } from "../../changes/watch.ts";
import { type FileStore, locationOf } from "../../content/file-store.ts";
import type { DioramaStore, ListScope } from "../diorama-store.ts";
import { deletePurgedFiles } from "../file-deletions.ts";

import type { AccessLookup } from "./access-lookup.ts";
import { deletedCursor, listCursor } from "./list-cursor.ts";
import { invalid } from "./outcomes.ts";

const pinnedShown = 24;

/** An org's busiest moments would otherwise have every open library read without a pause. */
const libraryRefreshGap = Temporal.Duration.from({ seconds: 1 });

const searchTerms = (query: string) => [...new Set(query.split(/\s+/).filter(Boolean))];

export const createLibrary = ({
  principal,
  dioramas,
  files,
  changes,
  accessLookup: { getAllowed, getReadable },
}: {
  principal: Principal;
  dioramas: DioramaStore;
  files: FileStore;
  changes: ChangeFeed;
  accessLookup: AccessLookup;
}) => {
  const getAllowedDeleted = async <Action extends DioramaAction>(id: string, action: Action) =>
    authorize(principal, action, await dioramas.getDeletedDiorama(id, principal));

  return {
    /** A cursor fixes the other arguments. If the caller also gives them, they must match the cursor. */
    list: async ({
      limit,
      cursor,
      offset = 0,
      query,
      archived: archivedAsked,
      scope: scopeAsked,
    }: {
      limit: number;
      cursor?: string | undefined;
      offset?: number | undefined;
      query?: string | undefined;
      archived?: boolean | undefined;
      scope?: ListScope | undefined;
    }) => {
      const queried = searchTerms(query ?? "");
      const after = cursor === undefined ? undefined : listCursor.decode(cursor);
      if (cursor !== undefined && after === undefined) return invalid("Invalid cursor");
      if (after && queried.length > 0 && queried.join(" ") !== after.terms.join(" ")) {
        return invalid("The cursor is from a different search");
      }
      if (
        after &&
        ((archivedAsked ?? after.archived) !== after.archived ||
          (scopeAsked ?? after.scope) !== after.scope)
      ) {
        return invalid("The cursor is from a list of other dioramas");
      }
      const terms = after?.terms ?? queried;
      const archived = after?.archived ?? archivedAsked ?? false;
      const scope = after?.scope ?? scopeAsked ?? "direct";
      const [page, pinned] = await Promise.all([
        dioramas.listVisibleTo(principal, {
          limit: limit + 1,
          after,
          offset,
          terms,
          archived,
          scope,
        }),
        after === undefined && offset === 0 && terms.length === 0 && !archived && scope === "direct"
          ? dioramas.listPinnedBy(principal, pinnedShown)
          : undefined,
      ]);
      const visible = page.slice(0, limit);
      const last = visible.at(-1);
      return {
        outcome: "listed" as const,
        query: terms.length > 0 ? terms.join(" ") : undefined,
        archived,
        scope,
        dioramas: visible,
        /** Set only on the first page of the unsearched, unarchived `direct` list. */
        pinnedDioramas: pinned,
        nextCursor:
          page.length > limit && last
            ? listCursor.encode({ ...last, terms, archived, scope })
            : undefined,
      };
    },

    listInSpace: async (
      spaceId: string,
      {
        limit,
        offset,
        query,
        archived,
      }: { limit: number; offset: number; query: string | undefined; archived: boolean },
    ) => {
      const terms = searchTerms(query ?? "");
      const listed = await dioramas.listInSpace(principal, spaceId, {
        limit: limit + 1,
        offset,
        terms,
        archived,
      });
      if (listed.outcome !== "listed") return listed;
      return {
        outcome: "listed" as const,
        query: terms.length > 0 ? terms.join(" ") : undefined,
        dioramas: listed.dioramas.slice(0, limit),
        hasNext: listed.dioramas.length > limit,
      };
    },

    /** Also refreshes for changes that this person may not see, so callers mustn't reveal that it did. */
    watchLibrary: (listener: { refresh: () => Promise<void>; onError: (error: unknown) => void }) =>
      watchChanges({
        changes,
        source: { subjectId: principal.orgId, topic: "org-library" },
        alsoFollows: [{ subjectId: principal.id, topic: "person-library" }],
        recheckEvery: accessRecheckInterval,
        refreshAtMostEvery: libraryRefreshGap,
        ...listener,
      }),

    setPinned: async (id: string, pinned: boolean) => {
      const access = await getReadable(id);
      if (!access) return notFound;
      await dioramas.setPinned(access, pinned);
      return { outcome: "changed" as const };
    },

    setArchived: async (id: string, archived: boolean) => {
      const access = await getAllowed(id, "archive");
      if (access.outcome !== "allowed") return access;
      return dioramas.setArchived(access, archived);
    },

    delete: async (id: string) => {
      const access = await getAllowed(id, "delete");
      if (access.outcome !== "allowed") return access;
      return dioramas.deleteDiorama(access);
    },

    listDeleted: async ({
      limit,
      cursor,
      offset = 0,
    }: {
      limit: number;
      cursor?: string | undefined;
      offset?: number | undefined;
    }) => {
      const after = cursor === undefined ? undefined : deletedCursor.decode(cursor);
      if (cursor !== undefined && after === undefined) return invalid("Invalid cursor");
      const page = await dioramas.listRestorableBy(principal, { limit: limit + 1, after, offset });
      const shown = page.slice(0, limit);
      const last = shown.at(-1);
      return {
        outcome: "listed" as const,
        dioramas: shown,
        nextCursor: page.length > limit && last ? deletedCursor.encode(last) : undefined,
      };
    },

    getDeleted: async (id: string) => {
      const access = await getAllowedDeleted(id, "restore");
      return access.outcome === "allowed" ? access.diorama : undefined;
    },

    restore: async (id: string) => {
      const access = await getAllowedDeleted(id, "restore");
      if (access.outcome !== "allowed") return access;
      return dioramas.restoreDiorama(access);
    },

    /** The cleanup deletes the files behind `fileErrors` later. */
    purge: async (id: string) => {
      const access = await getAllowedDeleted(id, "purge");
      if (access.outcome !== "allowed") return access;
      const purged = await dioramas.purgeDiorama(access);
      if (purged.outcome !== "purged") return purged;
      const fileErrors = await deletePurgedFiles(
        { dioramas, files },
        locationOf(access.diorama),
      ).then(
        (): unknown[] => [],
        (error: unknown) => [error],
      );
      return { ...purged, fileErrors };
    },
  };
};
