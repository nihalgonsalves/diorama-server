import { z } from "zod";

export const dioramaOwnerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("person"), userId: z.string() }),
  z.object({ type: z.literal("space"), spaceId: z.string() }),
]);

export type DioramaOwner = z.infer<typeof dioramaOwnerSchema>;

export const isOwnedBy = ({ owner }: { owner: DioramaOwner }, userId: string) =>
  owner.type === "person" && owner.userId === userId;
