import {
  dataLimits,
  type Filter,
  isTimeField,
  type Query,
  type Scalar,
} from "@diorama-server/protocol/data";
import { and, asc, desc, eq, gt, gte, isNotNull, lt, lte, ne, type SQL, sql } from "drizzle-orm";

import type { Database, Queries } from "./database.ts";
import { eachOf, isAmong, literal, sumOrZero } from "./expressions.ts";
import { pageData, pageDocuments } from "./schema.ts";

export const maxQueries = 5;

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

/** Not a parameter: a query repeats its paths, and D1 allows 100 parameters. */
const pathTo = (field: string) => literal(`$."${field}"`);
const valueOf = (field: string) => sql`(${pageDocuments.data} ->> ${pathTo(field)})`;
const typeOf = (field: string) => sql`json_type(${pageDocuments.data}, ${pathTo(field)})`;

const isNumber = (type: SQL) => sql`${type} in ('integer', 'real')`;

/** JSON writes 2^60 as 1152921504606847000, which SQLite reads as an integer. Compare as doubles. */
const asNumber = (value: SQL | number) => sql`cast(${value} as real)`;

const isAnyOf = (type: SQL, value: SQL, scalars: readonly Scalar[]) =>
  sql`exists (select 1 from ${eachOf(scalars)} as choice where case when choice.type in ('integer', 'real') then ${isNumber(type)} and ${asNumber(value)} = ${asNumber(sql`choice.atom`)} else ${type} = choice.type and ${value} is choice.atom end)`;

const isSameType = (type: SQL, scalar: NonNullable<Scalar>) => {
  if (typeof scalar === "boolean") return sql`${type} in ('true', 'false')`;
  return typeof scalar === "number" ? isNumber(type) : sql`${type} = 'text'`;
};

/** `case` makes SQLite check the time before the condition, on each row. */
const whileInTime = (isInTime: SQL, condition: SQL | undefined) =>
  sql`case when ${isInTime} then ${condition ?? sql`true`} end`;

const isElement = (field: string, scalar: Scalar, isInTime: SQL) =>
  sql`(${typeOf(field)} = 'array' and exists (select 1 from json_each(${pageDocuments.data}, ${pathTo(field)}) as element where ${whileInTime(isInTime, isAnyOf(sql`element.type`, sql`element.atom`, [scalar]))}))`;

const parseInstant = (value: Scalar) => Temporal.Instant.from(String(value));

const timeCondition = (column: (typeof timeColumns)[keyof typeof timeColumns], filter: Filter) => {
  if (filter.op === "in") return isAmong(column, filter.value.map(parseInstant));
  if (filter.op === "array-contains") return sql`false`;
  return comparisons[filter.op](column, parseInstant(filter.value));
};

const conditionOf = (filter: Filter, isInTime: SQL) => {
  if (isTimeField(filter.field)) return timeCondition(timeColumns[filter.field], filter);
  const { field } = filter;
  const type = typeOf(field);
  const value = valueOf(field);
  switch (filter.op) {
    case "in":
      return isAnyOf(type, value, filter.value);
    case "array-contains":
      return isElement(field, filter.value, isInTime);
    case "==":
      return isAnyOf(type, value, [filter.value]);
    case "!=":
      return sql`(${type} is not null and not ${isAnyOf(type, value, [filter.value])})`;
    case "<":
    case "<=":
    case ">":
    case ">=": {
      if (filter.value === null) {
        return filter.op.endsWith("=") ? isAnyOf(type, value, [null]) : sql`false`;
      }
      const isInOrder = comparisons[filter.op];
      return and(
        isSameType(type, filter.value),
        typeof filter.value === "string"
          ? isInOrder(value, filter.value)
          : isInOrder(asNumber(value), Number(filter.value)),
      );
    }
    default:
      return filter satisfies never;
  }
};

/** All arrays are equal, and so are all objects. */
const sortKeysOf = (name: string) => {
  if (isTimeField(name)) return [timeColumns[name]];
  const type = typeOf(name);
  return [
    sql`case ${type} when 'null' then 1 when 'false' then 2 when 'true' then 2 when 'integer' then 3 when 'real' then 3 when 'text' then 4 when 'array' then 5 else 6 end`,
    sql`case when ${type} = 'text' then ${valueOf(name)} when ${type} not in ('array', 'object') then ${asNumber(valueOf(name))} end`,
  ];
};

export const countSearchedElements = async (
  db: Database,
  dioramaId: string,
  { collection, where = [] }: Query,
) => {
  const counts = where.flatMap(({ op, field }) =>
    op === "array-contains" && !isTimeField(field)
      ? [sql`coalesce(json_array_length(${pageDocuments.data}, ${pathTo(field)}), 0)`]
      : [],
  );
  if (counts.length === 0) return 0;
  const [row] = await db
    .select({ elements: sumOrZero(sql`(${sql.join(counts, sql` + `)})`) })
    .from(pageDocuments)
    .where(and(eq(pageDocuments.dioramaId, dioramaId), eq(pageDocuments.collection, collection)));
  return row?.elements ?? 0;
};

/** One statement, so that the change number and the documents come from one snapshot. */
export const selectQuery = async (
  { db, isInTime = sql`true` }: Queries,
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
  const matchesFilters = and(
    ...where.map((filter) => conditionOf(filter, isInTime)),
    ...orderBy.map(({ field }) => (isTimeField(field) ? undefined : isNotNull(typeOf(field)))),
  );
  const inOrder = sql`over (order by ${sql.join(order, sql`, `)})`;
  const matches = db.$with("matches").as(
    db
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
          whileInTime(isInTime, matchesFilters),
        ),
      )
      .orderBy(...order)
      .limit(limit + 1),
  );
  const rows = await db
    .with(matches)
    .select({ seq: pageData.seq, matched: db.$count(matches), document: documentColumns })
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
