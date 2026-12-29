import * as z from "zod/mini";

import { documentPathSchema, querySchema } from "./data.ts";
import { roles } from "./roles.ts";
import type { JsonValue } from "./runtime-api.ts";

const base = "/_diorama/data/v1";

export const dataEndpoints = {
  me: `${base}/me`,
  get: `${base}/get`,
  query: `${base}/query`,
  write: `${base}/write`,
  watch: `${base}/watch`,
};

const personSchema = z.object({ id: z.string(), name: z.nullable(z.string()) });

export const meSchema = z.object({ ...personSchema.shape, role: z.enum(roles) });

export const getRequestSchema = z.object({ path: documentPathSchema });

export const watchTargetParam = "target";

export const watchTargetSchema = z.union([
  z.object({ path: documentPathSchema }),
  z.object({ query: querySchema }),
]);

const seq = z.int().check(z.nonnegative());

/** Responses come from the page's own server, which checked documents as they were written. */
export const pageDocumentSchema = z.object({
  path: z.string(),
  data: z.record(z.string(), z.custom<JsonValue>()),
  version: z.int(),
  createdBy: personSchema,
  updatedBy: personSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type PageDocument = z.infer<typeof pageDocumentSchema>;

const forbiddenSchema = z.object({ outcome: z.literal("forbidden") });

export const documentReadSchema = z.union([
  z.object({ outcome: z.literal("read"), seq, document: z.nullable(pageDocumentSchema) }),
  forbiddenSchema,
]);

export const queryReadSchema = z.union([
  z.object({
    outcome: z.literal("read"),
    seq,
    documents: z.array(pageDocumentSchema),
    hasMore: z.boolean(),
  }),
  forbiddenSchema,
]);

export const writeResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("written"), version: z.int() }),
  z.object({
    outcome: z.literal("conflict"),
    path: z.string(),
    currentVersion: z.nullable(z.int()),
  }),
  z.object({ outcome: z.literal("too-large"), path: z.string() }),
  z.object({ outcome: z.literal("forbidden"), path: z.string() }),
  z.object({ outcome: z.literal("quota-exceeded") }),
  z.object({ outcome: z.literal("rate-limited") }),
]);

export const snapshotEvent = "snapshot";
export const readFailedEvent = "read-failed";
