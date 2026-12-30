import type { Principal } from "@diorama-server/core/auth/principal";
import type { Services } from "@diorama-server/core/services";

import type { Config } from "../config.ts";
import { summariseWith } from "../mcp/summaries.ts";
import type { Library, LibraryInput } from "../shared/library.ts";

const pageSize = 48;

export const createIndexData =
  ({ config, dioramasFor }: { config: Config; dioramasFor: Services["dioramasFor"] }) =>
  async (principal: Principal, { q, page = 1, ...search }: LibraryInput) => {
    const listed = await dioramasFor(principal).list({
      ...search,
      query: q,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    if (listed.outcome === "invalid") return { outcome: "invalid" } as const;
    const { query, scope, archived, dioramas, pinnedDioramas, nextCursor } = listed;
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
