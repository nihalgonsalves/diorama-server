import type { Principal } from "@diorama-server/core/auth/principal";
import type { Services } from "@diorama-server/core/services";

import { deletedSummary } from "../mcp/summaries.ts";
import type { DeletedInput, DeletedList } from "../shared/library.ts";

const pageSize = 48;

export const createDeletedData =
  ({ dioramasFor }: { dioramasFor: Services["dioramasFor"] }) =>
  async (principal: Principal, { page = 1 }: DeletedInput) => {
    const listed = await dioramasFor(principal).listDeleted({
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    if (listed.outcome === "invalid") return { outcome: "invalid" } as const;
    const { dioramas, nextCursor } = listed;
    const deleted: DeletedList = {
      dioramas: dioramas.map(deletedSummary),
      has_next: nextCursor !== undefined,
    };
    return { outcome: "listed", deleted } as const;
  };

export type DeletedData = ReturnType<typeof createDeletedData>;
