import { typeIdSchema } from "@diorama-server/core/type-ids";
import { httpUrlSchema } from "@diorama-server/core/urls";
import { z } from "zod";

import { dioramaIdInputSchema, spaceUuidSchema } from "./diorama-tools.ts";
import { spaceListSchema } from "./spaces.ts";

export const linkedSpaceListSchema = spaceListSchema.extend({
  org_name: z.string(),
  spaces: z.array(
    spaceListSchema.shape.spaces.element.extend({
      url: httpUrlSchema().describe("Where a signed-in user who can use the space can open it."),
    }),
  ),
  spaces_url: httpUrlSchema(),
});

export const moveDioramaInputSchema = dioramaIdInputSchema.extend({
  space_id: spaceUuidSchema
    .optional()
    .describe("The space the user named, from list_spaces. They can choose another one."),
});

export const moveDioramaOutputSchema = z.object({
  status: z.enum(["moved", "not-moved"]),
  message: z.string(),
  space_id: typeIdSchema("spc").optional(),
  move_url: httpUrlSchema().optional(),
});

export const moveDestinationsSchema = spaceListSchema.extend({
  org_name: z.string(),
  current_space_id: typeIdSchema("spc").optional(),
});

export type MoveDestinations = z.infer<typeof moveDestinationsSchema>;

export const moveInputSchema = dioramaIdInputSchema.extend({
  to: z.discriminatedUnion("type", [
    z.object({ type: z.literal("own-library") }),
    z.object({ type: z.literal("space"), space_id: spaceUuidSchema }),
  ]),
});

export type MoveInput = z.input<typeof moveInputSchema>;
