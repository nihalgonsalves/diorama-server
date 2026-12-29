import { uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { z } from "zod";

import { dioramaUuidSchema } from "./diorama-tools.ts";
import { personSchema } from "./sharing.ts";

const privateAreaSchema = personSchema.extend({
  documents: z.int(),
  bytes: z.int(),
});

export type PrivateArea = z.infer<typeof privateAreaSchema>;

export const privateAreaListSchema = z.object({ areas: z.array(privateAreaSchema) });

export const clearPrivateAreaInputSchema = z.object({
  diorama_id: dioramaUuidSchema,
  user_id: uuidFromTypeIdSchema("usr"),
});
