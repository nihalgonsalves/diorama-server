import type { Refusal, TestRows, TestStorage, TestTable } from "@diorama-server/core/testing";
import { and, eq, getColumns } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import type { Database } from "./database.ts";
import * as schema from "./schema.ts";
import { createPostgresStores } from "./stores.ts";
import type { useTestDatabase } from "./testing.ts";

const tables: Record<TestTable, PgTable> = schema;

const columnOf = (table: PgTable, name: string) => {
  const column = getColumns(table)[name];
  if (!column) throw new Error(`No column ${name}`);
  return column;
};

const matching = (table: PgTable, where: Record<string, unknown>) =>
  and(...Object.entries(where).map(([name, value]) => eq(columnOf(table, name), value)));

/** Drizzle ignores the names of columns that don't exist. */
const checked = <Values extends Record<string, unknown>>(table: PgTable, values: Values) => {
  for (const name of Object.keys(values)) columnOf(table, name);
  return values;
};

const createTestRows = (db: Database): TestRows => ({
  find: async (table, where) =>
    db.select().from(tables[table]).where(matching(tables[table], where)),
  insert: async (table, ...rows) => {
    await db.insert(tables[table]).values(rows.map((row) => checked(tables[table], row)));
  },
  update: async (table, where, set) => {
    await db
      .update(tables[table])
      .set(checked(tables[table], set))
      .where(matching(tables[table], where));
  },
  delete: async (table, where) => {
    await db.delete(tables[table]).where(matching(tables[table], where));
  },
});

const refusals: Record<string, Refusal> = {
  "23503": "foreign-key",
  "23505": "unique",
  "23514": "check",
  "42501": "permission",
};

const refusalIn = (error: unknown): Refusal | undefined => {
  if (!(error instanceof Error)) return undefined;
  if ("code" in error) return refusals[String(error.code)];
  return refusalIn(error.cause);
};

const createTestStorage = (db: Database, contentDb: Database): TestStorage => {
  const { changes, content, data } = createPostgresStores(contentDb);
  return {
    ...createPostgresStores(db),
    contentServer: {
      changes,
      content,
      data,
      run: async (statement) => contentDb.$client.query(statement),
    },
    rows: createTestRows(db),
    refusalIn,
  };
};

export const usePostgresStorage = (getDb: ReturnType<typeof useTestDatabase>) => {
  let storage: TestStorage | undefined;
  return () => (storage ??= createTestStorage(getDb(), getDb.asContentServer()));
};
