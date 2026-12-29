import type { Principal } from "@diorama-server/core/auth/principal";
import type { Services } from "@diorama-server/core/services";

import type { Config } from "../config.ts";
import { deletedSummary } from "../mcp/summaries.ts";
import { listDioramasInputSchema } from "../shared/diorama-tools.ts";
import { daysOf } from "../shared/locale.ts";

const querySchema = listDioramasInputSchema.pick({ cursor: true });
const pageSize = 48;

export const createDeletedData =
  ({ config, dioramasFor }: { config: Config; dioramasFor: Services["dioramasFor"] }) =>
  async (principal: Principal, query: string) => {
    const parsed = querySchema.safeParse(Object.fromEntries(new URLSearchParams(query)));
    if (!parsed.success) return { outcome: "invalid" } as const;
    const { cursor } = parsed.data;
    const listed = await dioramasFor(principal).listDeleted({ limit: pageSize, cursor });
    if (listed.outcome === "invalid") return { outcome: "invalid" } as const;
    return {
      outcome: "listed",
      dioramas: listed.dioramas.map(deletedSummary),
      isFirstPage: cursor === undefined,
      nextCursor: listed.nextCursor,
      retention: daysOf(config.deletedRetention),
    } as const;
  };

export type DeletedData = ReturnType<typeof createDeletedData>;
