import { exists, type GetColumnData, type SQL, sql } from "drizzle-orm";
import { type PgColumn, type PgTable, QueryBuilder } from "drizzle-orm/pg-core";

export const now = sql<Temporal.Instant>`now()`;

export const clockTimestamp = sql`clock_timestamp()`.mapWith((value: unknown) =>
  Temporal.Instant.from(String(value)),
);

export const falseIfNull = (condition: SQL | undefined) =>
  sql<boolean>`coalesce(${condition}, false)`;

export const jsonText = (column: PgColumn, key: string) =>
  sql`(${column} ->> ${key})`.mapWith(String);

export const lowerCase = (column: PgColumn) => sql`lower(${column})`.mapWith(String);

export const isAnyTrue = (column: PgColumn) => sql`bool_or(${column})`.mapWith(Boolean);

export const existsIn = (table: PgTable, where: SQL | undefined) =>
  exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(table)
      .where(where),
  );

export const excluded = <Column extends PgColumn>(column: Column) =>
  sql<GetColumnData<Column>>`excluded.${sql.identifier(column.name)}`;

const castTypeOf = (column: PgColumn) =>
  sql.raw(`${column.getSQLType()}${"[]".repeat(column.dimensions)}`);

export const valueFor = <Column extends PgColumn>(column: Column, value: GetColumnData<Column>) =>
  sql<GetColumnData<Column>>`${sql.param(value, column)}::${castTypeOf(column)}`.as(column.name);

export const sumOrZero = (value: PgColumn | SQL, filter?: SQL) =>
  sql`coalesce(sum(${value})${filter ? sql` filter (where ${filter})` : sql``}, 0)`.mapWith(Number);

export const isPairBefore = <First extends PgColumn, Second extends PgColumn>(
  [first, second]: readonly [First, Second],
  [firstValue, secondValue]: readonly [GetColumnData<First, "raw">, GetColumnData<Second, "raw">],
) =>
  sql`(${first}, ${second}) < (${sql.param(firstValue, first)}::${castTypeOf(first)}, ${sql.param(secondValue, second)}::${castTypeOf(second)})`;
