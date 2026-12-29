import * as z from "zod/mini";

import { returnPathSchema, secretPattern } from "./shell.ts";

/**
 * Each `begin` URL gets a fresh nonce that its binding message echoes. Pages share `begin`'s origin
 * and can post bindings too, without the nonce.
 */
export const beginNonceParam = "nonce";
export const beginNonceSchema = z.uuid();

export const contentHostMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("dioramas:binding"),
    binding: z.string().check(z.regex(secretPattern)),
    nonce: beginNonceSchema,
  }),
  z.object({
    type: z.literal("dioramas:grant-required"),
    path: returnPathSchema,
  }),
]);

export type ContentHostMessage = z.infer<typeof contentHostMessageSchema>;
