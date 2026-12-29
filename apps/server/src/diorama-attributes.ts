import { typeId, typeIdSchema } from "@diorama-server/core/type-ids";
import { z } from "zod";

const rawOrParsedInputSchema = z.object({
  diorama_id: z.union([typeIdSchema("dio"), z.uuid().transform((uuid) => typeId("dio", uuid))]),
});

export const dioramaAttributes = (rawOrParsedInput: unknown) => {
  const { data } = rawOrParsedInputSchema.safeParse(rawOrParsedInput);
  return data ? { "diorama.id": data.diorama_id } : {};
};
