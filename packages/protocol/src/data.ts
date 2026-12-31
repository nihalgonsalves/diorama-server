import * as z from "zod/mini";

export const dataLimits = {
  maxPathSegments: 10,
  maxSegmentLength: 128,
  maxFieldNameLength: 128,
  maxWritesPerBatch: 50,
  maxFilters: 8,
  maxOrderings: 3,
  maxInValues: 10,
  maxFilterTextLength: 1500,
  maxQueryLimit: 500,
  maxNesting: 1000,
};

const segmentPattern = /^[\w.~-]+$/;

export const isSegment = (segment: string) =>
  segment.length <= dataLimits.maxSegmentLength &&
  segmentPattern.test(segment) &&
  segment !== "." &&
  segment !== "..";

export const splitDataPath = (path: string) => path.split("/");

export const collectionOf = (documentPath: string) =>
  documentPath.slice(0, documentPath.lastIndexOf("/"));

const pathWith = (parity: 0 | 1, kind: string) =>
  z.string().check(
    z.refine((path) => {
      const segments = splitDataPath(path);
      return (
        segments.length <= dataLimits.maxPathSegments &&
        segments.length % 2 === parity &&
        segments.every(isSegment)
      );
    }, `${kind} paths alternate collection and document names, separated by /, with letters, digits and . _ ~ - only`),
  );

export const documentPathSchema = pathWith(0, "Document");

export const collectionPathSchema = pathWith(1, "Collection");

const timeFields = ["$createdAt", "$updatedAt"] as const;

export const isTimeField = (field: string): field is (typeof timeFields)[number] =>
  timeFields.some((name) => name === field);

const fieldNameSchema = z
  .string()
  .check(
    z.maxLength(dataLimits.maxFieldNameLength),
    z.regex(
      /^(?:[\w-]+|\$createdAt|\$updatedAt)$/,
      "Queries use fields named with letters, digits, _ and - only, or $createdAt or $updatedAt",
    ),
  );

const hasProtoKey = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  (Object.hasOwn(value, "__proto__") || Object.values(value).some(hasProtoKey));

const unstorableText = "Text must not contain U+0000 or an unpaired surrogate";

export const isStorableText = (text: string) => text.isWellFormed() && !text.includes("\0");

const hasOnlyStorableText = (value: unknown): boolean => {
  if (typeof value === "string") return isStorableText(value);
  if (typeof value !== "object" || value === null) return true;
  return Object.entries(value).every(
    ([key, nested]) => isStorableText(key) && hasOnlyStorableText(nested),
  );
};

const isNestedWithin = (value: unknown, levels: number): boolean =>
  typeof value !== "object" ||
  value === null ||
  (levels > 0 && Object.values(value).every((nested) => isNestedWithin(nested, levels - 1)));

/** zod drops `__proto__` keys while parsing, so they're refused first rather than lost. */
export const documentDataSchema = z.pipe(
  z.unknown().check(
    z.refine(
      (value) => isNestedWithin(value, dataLimits.maxNesting),
      `Data can be nested at most ${dataLimits.maxNesting} levels deep`,
    ),
    z.refine((value) => !hasProtoKey(value), "Fields can't be named __proto__"),
    z.refine(hasOnlyStorableText, unstorableText),
  ),
  z.record(z.string(), z.json()),
);

export type DocumentData = z.infer<typeof documentDataSchema>;

const version = z.int().check(z.positive());

export const writeSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("set"),
    path: documentPathSchema,
    data: documentDataSchema,
    ifVersion: z.nullable(version),
  }),
  z.object({
    op: z.literal("update"),
    path: documentPathSchema,
    data: documentDataSchema,
    ifVersion: version,
  }),
  z.object({
    op: z.literal("delete"),
    path: documentPathSchema,
    ifVersion: version,
  }),
]);

/** All or none. */
export const writeBatchSchema = z.object({
  writes: z.array(writeSchema).check(
    z.minLength(1),
    z.maxLength(dataLimits.maxWritesPerBatch),
    z.refine(
      (writes) => new Set(writes.map(({ path }) => path)).size === writes.length,
      "A batch writes each document at most once",
    ),
  ),
});

export type WriteBatch = z.infer<typeof writeBatchSchema>;

const storableStringSchema = z.string().check(z.refine(isStorableText, unstorableText));

const scalarSchema = z.union([
  storableStringSchema.check(z.maxLength(dataLimits.maxFilterTextLength)),
  z.number(),
  z.boolean(),
  z.null(),
]);

export type Scalar = z.infer<typeof scalarSchema>;

const dateTimeSchema = z.iso.datetime({ offset: true });

const earliestTime = Date.parse("0001-01-01T00:00:00Z");
const latestTime = Date.parse("9999-12-31T23:59:59.999Z");

const isTime = (value: Scalar) => {
  const text = dateTimeSchema.safeParse(value).data;
  if (text === undefined || /\.\d{4}/.test(text)) return false;
  const time = Date.parse(text);
  return time >= earliestTime && time <= latestTime;
};

export const filterSchema = z
  .union([
    z.object({
      field: fieldNameSchema,
      op: z.enum(["==", "!=", "<", "<=", ">", ">=", "array-contains"]),
      value: scalarSchema,
    }),
    z.object({
      field: fieldNameSchema,
      op: z.literal("in"),
      value: z.array(scalarSchema).check(z.minLength(1), z.maxLength(dataLimits.maxInValues)),
    }),
  ])
  .check(
    z.refine(
      ({ field, value }) => !isTimeField(field) || [value].flat().every(isTime),
      "$createdAt and $updatedAt need an ISO 8601 time from year 0001 to year 9999 UTC, with at most 3 decimal places in the seconds, such as 2026-01-31T09:30:00.000Z",
    ),
  );

export type Filter = z.infer<typeof filterSchema>;

export const querySchema = z.object({
  collection: collectionPathSchema,
  where: z.optional(z.array(filterSchema).check(z.maxLength(dataLimits.maxFilters))),
  orderBy: z.optional(
    z
      .array(z.object({ field: fieldNameSchema, direction: z.enum(["asc", "desc"]) }))
      .check(z.maxLength(dataLimits.maxOrderings)),
  ),
  limit: z.optional(z.int().check(z.positive(), z.lte(dataLimits.maxQueryLimit))),
});

export type Query = z.infer<typeof querySchema>;
