import type { TypeId } from "@diorama-server/core/type-ids";

import { viewApi } from "../app.ts";

export const versionsQuery = (id: TypeId<"dio">) =>
  viewApi.dioramas.versions.queryOptions({ input: { diorama_id: id } });
