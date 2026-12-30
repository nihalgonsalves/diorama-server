import { z } from "zod";

import {
  deletedSummarySchema,
  listDioramasOutputSchema,
  listScopeSchema,
  searchQuerySchema,
} from "./diorama-tools.ts";

const pageNumberSchema = z.codec(z.string().regex(/^[1-9]\d{0,2}$/), z.int(), {
  decode: Number,
  encode: String,
});

export const libraryInputSchema = z.object({
  page: pageNumberSchema.optional(),
  q: searchQuerySchema.optional(),
  scope: listScopeSchema.optional(),
  archived: z.stringbool().optional(),
});

export type LibraryInput = z.infer<typeof libraryInputSchema>;

export const librarySchema = listDioramasOutputSchema
  .omit({ org_kind: true, next_cursor: true })
  .extend({ has_next: z.boolean() });

export type Library = z.infer<typeof librarySchema>;

export const deletedInputSchema = z.object({ page: pageNumberSchema.optional() });

export type DeletedInput = z.infer<typeof deletedInputSchema>;

export const deletedListSchema = z.object({
  dioramas: z.array(deletedSummarySchema),
  has_next: z.boolean(),
});

export type DeletedList = z.infer<typeof deletedListSchema>;
