import {
  dataLimits,
  type Filter,
  isTimeField,
  type Query,
  type Scalar,
} from "@diorama-server/protocol/data";
import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  lt,
  lte,
  ne,
  type SQL,
  sql,
} from "drizzle-orm";

import type { Transaction } from "./database.ts";
import { pageData, pageDocuments } from "./schema.ts";

export const documentColumns = {
  path: pageDocuments.path,
  data: pageDocuments.data,
  version: pageDocuments.version,
  bytes: pageDocuments.bytes,
  createdBy: pageDocuments.createdBy,
  updatedBy: pageDocuments.updatedBy,
  createdAt: pageDocuments.createdAt,
  updatedAt: pageDocuments.updatedAt,
};

const timeColumns = { $createdAt: pageDocuments.createdAt, $updatedAt: pageDocuments.updatedAt };

const comparisons = { "==": eq, "!=": ne, "<": lt, "<=": lte, ">": gt, ">=": gte };

const jsonb = (value: Scalar | Scalar[]) => sql`${JSON.stringify(value)}::jsonb`;

const fieldOf = (field: string) => sql`(${pageDocuments.data} -> ${field})`;
const textOf = (field: string) => sql`(${pageDocuments.data} ->> ${field}) collate "C"`;
const typeOf = (value: SQL) => sql`jsonb_typeof(${value})`;

const parseInstant = (value: Scalar) => Temporal.Instant.from(String(value));

const timeCondition = (column: (typeof timeColumns)[keyof typeof timeColumns], filter: Filter) => {
  if (filter.op === "in") return inArray(column, filter.value.map(parseInstant));
  if (filter.op === "array-contains") return sql`false`;
  return comparisons[filter.op](column, parseInstant(filter.value));
};

const conditionOf = (filter: Filter) => {
  if (isTimeField(filter.field)) return timeCondition(timeColumns[filter.field], filter);
  const field = fieldOf(filter.field);
  switch (filter.op) {
    case "in":
      return inArray(field, filter.value.map(jsonb));
    case "array-contains":
      return arrayContains(field, jsonb([filter.value]));
    case "==":
    case "!=":
      return comparisons[filter.op](field, jsonb(filter.value));
    case "<":
    case "<=":
    case ">":
    case ">=":
      return and(
        eq(typeOf(field), typeOf(jsonb(filter.value))),
        typeof filter.value === "string"
          ? comparisons[filter.op](textOf(filter.field), filter.value)
          : comparisons[filter.op](field, jsonb(filter.value)),
      );
    default:
      return filter satisfies never;
  }
};

/** All arrays are equal, and so are all objects. */
const sortKeysOf = (name: string) => {
  if (isTimeField(name)) return [timeColumns[name]];
  const field = fieldOf(name);
  const type = typeOf(field);
  return [
    sql`array_position(array['null', 'boolean', 'number', 'string', 'array', 'object'], ${type})`,
    sql`case when ${type} = 'string' then ${textOf(name)} end`,
    sql`case when ${type} in ('boolean', 'number') then ${field} end`,
  ];
};

/** One statement, so that the change number and the documents come from one snapshot. */
export const selectQuery = async (
  tx: Transaction,
  dioramaId: string,
  { collection, where = [], orderBy = [], limit = dataLimits.maxQueryLimit }: Query,
  maxBytes: number,
) => {
  const order = [
    ...orderBy.flatMap(({ field, direction }) =>
      sortKeysOf(field).map((key) => (direction === "asc" ? asc(key) : desc(key))),
    ),
    asc(pageDocuments.path),
  ];
  const inOrder = sql`over (order by ${sql.join(order, sql`, `)})`;
  const matches = tx.$with("matches").as(
    tx
      .select({
        path: pageDocuments.path,
        position: sql`row_number() ${inOrder}`.mapWith(Number).as("position"),
        bytesSoFar: sql`sum(${pageDocuments.bytes}) ${inOrder}`.mapWith(Number).as("bytes_so_far"),
      })
      .from(pageDocuments)
      .where(
        and(
          eq(pageDocuments.dioramaId, dioramaId),
          eq(pageDocuments.collection, collection),
          ...where.map(conditionOf),
          ...orderBy.map(({ field }) =>
            isTimeField(field) ? undefined : isNotNull(fieldOf(field)),
          ),
        ),
      )
      .orderBy(...order)
      .limit(limit + 1),
  );
  const rows = await tx
    .with(matches)
    .select({ seq: pageData.seq, matched: tx.$count(matches), document: documentColumns })
    .from(pageData)
    .leftJoin(matches, and(lte(matches.position, limit), lte(matches.bytesSoFar, maxBytes)))
    .leftJoin(
      pageDocuments,
      and(eq(pageDocuments.dioramaId, pageData.dioramaId), eq(pageDocuments.path, matches.path)),
    )
    .where(eq(pageData.dioramaId, dioramaId))
    .orderBy(asc(matches.position));

  const documents = rows.flatMap(({ document }) => (document ? [document] : []));
  return {
    seq: rows[0]?.seq ?? 0,
    documents,
    hasMore: (rows[0]?.matched ?? 0) > documents.length,
  };
};
