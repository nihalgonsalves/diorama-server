import type { Principal } from "@diorama-server/core/auth/principal";
import type { Services } from "@diorama-server/core/services";

import type { Config } from "../config.ts";
import { summariseWith } from "../mcp/summaries.ts";
import type { Library, LibraryInput, SpaceLibrary, SpaceLibraryQuery } from "../shared/library.ts";

const pageSize = 48;

export const createIndexData =
  ({ config, dioramasFor }: { config: Config; dioramasFor: Services["dioramasFor"] }) =>
  async (principal: Principal, { q, page = 1, scope = "direct", archived }: LibraryInput) => {
    const listed = await dioramasFor(principal).list({
      scope,
      archived,
      query: q,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    if (listed.outcome !== "listed") return { outcome: "invalid" } as const;
    const { query, dioramas, pinnedDioramas, nextCursor } = listed;
    const summarise = summariseWith(config, principal);
    const library: Library = {
      ...(query === undefined ? {} : { query }),
      scope,
      ...(archived ? { archived: true } : {}),
      dioramas: dioramas.map(summarise),
      ...(pinnedDioramas === undefined ? {} : { pinned_dioramas: pinnedDioramas.map(summarise) }),
      has_next: nextCursor !== undefined,
    };
    return { outcome: "listed", library } as const;
  };

export type IndexData = ReturnType<typeof createIndexData>;

export const createSpaceLibraryData =
  ({ config, dioramasFor }: { config: Config; dioramasFor: Services["dioramasFor"] }) =>
  async (
    principal: Principal,
    spaceId: string,
    { q, page = 1, archived = false }: SpaceLibraryQuery,
  ) => {
    const listed = await dioramasFor(principal).list({
      spaceId,
      query: q,
      archived,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    if (listed.outcome !== "listed") return { outcome: "not-found" } as const;
    const { query, dioramas, nextCursor } = listed;
    const library: SpaceLibrary = {
      ...(query === undefined ? {} : { query }),
      ...(archived ? { archived: true } : {}),
      dioramas: dioramas.map(summariseWith(config, principal)),
      has_next: nextCursor !== undefined,
    };
    return { outcome: "listed", library } as const;
  };

export type SpaceLibraryData = ReturnType<typeof createSpaceLibraryData>;
