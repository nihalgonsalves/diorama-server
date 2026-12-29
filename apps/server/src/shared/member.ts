import { orgMemberSchema } from "@diorama-server/core/auth/principal";
import { typeIdSchema } from "@diorama-server/core/type-ids";

export const memberSummarySchema = orgMemberSchema.extend({
  id: typeIdSchema("usr"),
  orgId: typeIdSchema("org"),
});
