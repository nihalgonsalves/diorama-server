import { type GetColumnData, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

export const now = sql<Temporal.Instant>`now()`;

export const clockTimestamp = sql`clock_timestamp()`.mapWith((value: unknown) =>
  Temporal.Instant.from(String(value)),
);

export const falseIfNull = (condition: SQL | undefined) =>
  sql<boolean>`coalesce(${condition}, false)`;

export const excluded = <Column extends PgColumn>(column: Column) =>
  sql<GetColumnData<Column>>`excluded.${sql.identifier(column.name)}`;

const castTypeOf = (column: PgColumn) =>
  sql.raw(`${column.getSQLType()}${"[]".repeat(column.dimensions)}`);

export const valueFor = <Column extends PgColumn>(column: Column, value: GetColumnData<Column>) =>
  sql<GetColumnData<Column>>`${sql.param(value, column)}::${castTypeOf(column)}`.as(column.name);

export const sumOrZero = (column: PgColumn, filter?: SQL) =>
  sql`coalesce(sum(${column})${filter ? sql` filter (where ${filter})` : sql``}, 0)`.mapWith(
    Number,
  );
