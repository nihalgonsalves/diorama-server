import {
  eq,
  exists,
  type GetColumnData,
  getColumns,
  type InferSelectModel,
  isNull,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  QueryBuilder,
  type SQLiteColumn,
  type SQLiteTable,
  type SQLiteView,
} from "drizzle-orm/sqlite-core";

/** The same throughout a statement, but not throughout a batch. */
export const now = sql<Temporal.Instant>`(cast(round(unixepoch('subsec') * 1000) as integer))`;

export const isTrue = (condition: SQL | undefined) =>
  sql<boolean>`coalesce(${condition}, 0)`.mapWith(Boolean);

export const jsonText = (column: SQLiteColumn, key: string) =>
  sql`(${column} ->> ${key})`.mapWith(String);

export const lowerCase = (column: SQLiteColumn) => sql`lower(${column})`.mapWith(String);

export const isAnyTrue = (column: SQLiteColumn) => sql`max(${column})`.mapWith(Boolean);

export const excluded = <Column extends SQLiteColumn>(column: Column) =>
  sql<GetColumnData<Column>>`excluded.${sql.identifier(column.name)}`;

export const valueFor = <Column extends SQLiteColumn>(
  column: Column,
  value: GetColumnData<Column>,
) => sql<GetColumnData<Column>>`${sql.param(value, column)}`.as(column.name);

export const sumOrZero = (column: SQLiteColumn | SQL, filter?: SQL) =>
  sql`coalesce(sum(${column})${filter ? sql` filter (where ${filter})` : sql``}, 0)`.mapWith(
    Number,
  );

/** Folds letters outside ASCII too, which SQLite's `lower` doesn't. */
export const foldCase = (text: string) => text.toLowerCase();

/** One parameter however many values there are: D1 allows 100 in a statement. */
export const eachOf = (values: unknown) => sql`json_each(${JSON.stringify(values)})`;

export const oneRow = sql`(select 1) as one_row`;

export const literal = (text: string) => sql.raw(`'${text.replaceAll("'", "''")}'`);

export const isSame = <Column extends SQLiteColumn>(
  column: Column,
  value: GetColumnData<Column, "raw"> | null,
) => (value === null ? isNull(column) : eq(column, value));

export const existsIn = (table: SQLiteTable | SQLiteView, where: SQL | undefined) =>
  exists(
    new QueryBuilder()
      .select({ one: sql`1` })
      .from(table)
      .where(where),
  );

export const isAmong = <Column extends SQLiteColumn>(
  column: Column,
  values: Iterable<GetColumnData<Column, "raw">>,
) =>
  sql`${column} in (select value from ${eachOf(Array.from(values, (value): unknown => column.mapToDriverValue(value)))})`;

type Row<Table extends SQLiteTable> = InferSelectModel<Table>;

export const selectRows = <
  Table extends SQLiteTable,
  Shared extends keyof Row<Table> & string = never,
>(
  table: Table,
  rows: readonly Omit<Row<Table>, Shared>[],
  shared?: Record<Shared, SQL>,
) => {
  const columns = Object.entries(getColumns(table));
  const sharedValues = new Map(Object.entries<SQL | undefined>(shared ?? {}));
  const encoded = rows.map((row) => {
    const values = new Map<string, unknown>(Object.entries(row));
    return columns.map(([name, column]): unknown => {
      const value = values.get(name) ?? null;
      return value === null ? null : column.mapToDriverValue(value);
    });
  });
  const selected = columns.map(
    ([name], index) => sharedValues.get(name) ?? sql`value ->> ${sql.raw(String(index))}`,
  );
  // `where true` keeps SQLite from reading a following `on conflict` as a join's condition.
  return sql`select ${sql.join(selected, sql`, `)} from ${eachOf(encoded)} where true`;
};

export const isPairAmong = (
  columns: readonly [SQLiteColumn, SQLiteColumn],
  pairs: readonly (readonly [string, string])[],
) => sql`(${columns[0]}, ${columns[1]}) in (select value ->> 0, value ->> 1 from ${eachOf(pairs)})`;

export const isPairBefore = <First extends SQLiteColumn, Second extends SQLiteColumn>(
  [first, second]: readonly [First, Second],
  [firstValue, secondValue]: readonly [GetColumnData<First, "raw">, GetColumnData<Second, "raw">],
) =>
  sql`(${first}, ${second}) < (${sql.param(firstValue, first)}, ${sql.param(secondValue, second)})`;
