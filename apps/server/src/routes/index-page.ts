import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { Services } from "@diorama-server/core/services";
import { z } from "zod";

import type { Config } from "../config.ts";
import { summariseWith } from "../mcp/summaries.ts";
import {
  listDioramasInputSchema,
  listScopeSchema,
  searchQuerySchema,
} from "../shared/diorama-tools.ts";

const querySchema = listDioramasInputSchema.pick({ cursor: true }).extend({
  q: searchQuerySchema.optional(),
  scope: listScopeSchema.optional(),
  archived: z.stringbool().optional(),
});
const pageSize = 48;

export const createIndexData =
  ({ config, dioramasFor }: { config: Config; dioramasFor: Services["dioramasFor"] }) =>
  async (principal: OrgMember, query: string) => {
    const summarise = summariseWith(config, principal);
    const parsed = querySchema.safeParse(Object.fromEntries(new URLSearchParams(query)));
    if (!parsed.success) return { outcome: "invalid" } as const;
    const listed = await dioramasFor(principal).list({
      limit: pageSize,
      cursor: parsed.data.cursor,
      query: parsed.data.q,
      scope: parsed.data.scope,
      archived: parsed.data.archived,
    });
    if (listed.outcome === "invalid") return { outcome: "invalid" } as const;
    return {
      outcome: "listed",
      query: listed.query,
      scope: listed.scope,
      archived: listed.archived,
      dioramas: listed.dioramas.map(summarise),
      pinned: listed.pinnedDioramas?.map(summarise),
      nextCursor: listed.nextCursor,
    } as const;
  };

export type IndexData = ReturnType<typeof createIndexData>;
