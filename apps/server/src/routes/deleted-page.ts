import type { Principal } from "@diorama-server/core/auth/principal";
import type { Services } from "@diorama-server/core/services";

import { deletedSummary } from "../mcp/summaries.ts";

export const createDeletedData =
  ({ dioramasFor }: { dioramasFor: Services["dioramasFor"] }) =>
  async (principal: Principal) =>
    (await dioramasFor(principal).listDeleted()).map(deletedSummary);

export type DeletedData = ReturnType<typeof createDeletedData>;
