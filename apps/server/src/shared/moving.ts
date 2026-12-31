import { typeIdSchema, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { z } from "zod";

import { dioramaIdInputSchema } from "./diorama-tools.ts";
import { spaceListSchema } from "./spaces.ts";

export const moveDestinationsSchema = spaceListSchema.extend({
  org_name: z.string(),
  current_space_id: typeIdSchema("spc").optional(),
});

export type MoveDestinations = z.infer<typeof moveDestinationsSchema>;

export const moveInputSchema = dioramaIdInputSchema.extend({
  to: z.discriminatedUnion("type", [
    z.object({ type: z.literal("own-library") }),
    z.object({ type: z.literal("space"), space_id: uuidFromTypeIdSchema("spc") }),
  ]),
});

export type MoveInput = z.input<typeof moveInputSchema>;
