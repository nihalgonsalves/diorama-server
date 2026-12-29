import { z } from "zod";

export const listLayoutSchema = z.enum(["grid", "list"]).catch("grid");

export type ListLayout = z.infer<typeof listLayoutSchema>;

/** Not a secret: the index reads it to show the layout last picked. */
export const listLayoutCookie = "diorama-list-layout";
