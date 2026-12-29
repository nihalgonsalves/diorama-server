import { changeTopicSchema } from "@diorama-server/core/changes/change-schemas";
import { queryLimits } from "@diorama-server/core/data/data-quotas";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { querySchema, writeSchema } from "@diorama-server/protocol/data";
import { writeResultSchema } from "@diorama-server/protocol/data-api";
import { z } from "zod";

/** RPC can't carry a `Temporal.Instant`, so calls to the object are JSON. */
const instantSchema = z.codec(z.number(), z.instanceof(Temporal.Instant), {
  decode: (milliseconds) => Temporal.Instant.fromEpochMilliseconds(milliseconds),
  encode: (instant) => instant.epochMilliseconds,
});

const operation = <Request extends z.ZodType, Answer extends z.ZodType>(
  name: string,
  request: Request,
  answer: Answer,
) => ({ name, request: jsonCodec(request), answer: jsonCodec(answer) });

type JsonOf<Value> = z.ZodCodec<z.ZodString, z.ZodType<Value>>;
export type Operation<Request, Answer> = {
  name: string;
  request: JsonOf<Request>;
  answer: JsonOf<Answer>;
};

const principalSchema = z.object({ id: z.string(), orgId: z.string() });

const documentSchema = z.object({
  path: z.string(),
  data: z.record(z.string(), z.json()),
  version: z.number(),
  bytes: z.number(),
  createdBy: z.string(),
  updatedBy: z.string(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});

const forbiddenSchema = z.object({ outcome: z.literal("forbidden") });
const notFoundSchema = z.object({ outcome: z.literal("not-found") });

export const objectOperations = {
  get: operation(
    "get",
    z.object({ principal: principalSchema, path: z.string() }),
    z.discriminatedUnion("outcome", [
      z.object({
        outcome: z.literal("read"),
        seq: z.number(),
        document: documentSchema.nullable(),
      }),
      forbiddenSchema,
    ]),
  ),
  query: operation(
    "query",
    z.object({
      principal: principalSchema,
      query: querySchema,
      maxBytes: z.number().max(queryLimits.maxBytes),
    }),
    z.discriminatedUnion("outcome", [
      z.object({
        outcome: z.literal("read"),
        seq: z.number(),
        documents: z.array(documentSchema),
        hasMore: z.boolean(),
      }),
      forbiddenSchema,
    ]),
  ),
  write: operation(
    "write",
    z.object({
      principal: principalSchema,
      batch: z.object({ writes: z.array(writeSchema) }),
    }),
    z.union([writeResultSchema, notFoundSchema]),
  ),
  listPrivateAreas: operation(
    "list-private-areas",
    z.object({ principal: principalSchema }),
    z.object({
      areas: z.array(z.object({ userId: z.string(), documents: z.number(), bytes: z.number() })),
    }),
  ),
  clearPrivateArea: operation(
    "clear-private-area",
    z.object({ principal: principalSchema, userId: z.string() }),
    z.discriminatedUnion("outcome", [z.object({ outcome: z.literal("cleared") }), notFoundSchema]),
  ),
  erasePrivateArea: operation(
    "erase-private-area",
    z.object({ userId: z.string() }),
    z.object({ outcome: z.literal("cleared") }),
  ),
  changed: operation("changed", z.object({ topics: z.array(changeTopicSchema) }), z.null()),
  purge: operation("purge", z.null(), z.null()),
};

export const notice = jsonCodec(z.object({ topic: changeTopicSchema, change: z.unknown() }));

export const ping = "ping";
export const pong = "pong";
