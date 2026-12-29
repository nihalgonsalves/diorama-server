import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createConcurrencyQueue } from "@diorama-server/core/concurrency";
import type { Refusal, TestRows, TestStorage, TestTable } from "@diorama-server/core/testing";
import { and, eq, getColumns } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll } from "vitest";

import { authorizeContent } from "./content-authorizer.ts";
import { createD1Client } from "./d1.ts";
import { createDatabase, type Database, type Queries } from "./database.ts";
import { migrateFileToLatest, migrationsFolder } from "./migrate.ts";
import * as schema from "./schema.ts";
import { openSqliteFile } from "./sqlite-file.ts";
import { createSqliteStores } from "./stores.ts";

const tables: Record<TestTable, SQLiteTable> = schema;

const columnOf = (table: SQLiteTable, name: string) => {
  const column = getColumns(table)[name];
  if (!column) throw new Error(`No column ${name}`);
  return column;
};

const matching = (table: SQLiteTable, where: Record<string, unknown>) =>
  and(...Object.entries(where).map(([name, value]) => eq(columnOf(table, name), value)));

/** Drizzle ignores the names of columns that don't exist. */
const checked = <Values extends Record<string, unknown>>(table: SQLiteTable, values: Values) => {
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

const refusals: [RegExp, Refusal][] = [
  [/FOREIGN KEY constraint failed/, "foreign-key"],
  [/UNIQUE constraint failed/, "unique"],
  [/CHECK constraint failed/, "check"],
  [/not authorized|access to .* is prohibited/, "permission"],
];

const refusalIn = (error: unknown): Refusal | undefined => {
  if (!(error instanceof Error)) return undefined;
  const found = refusals.find(([pattern]) => pattern.test(error.message));
  return found?.[1] ?? refusalIn(error.cause);
};

type OpenDatabase = { db: Database; queries?: Queries };

const createTestStorage = (app: OpenDatabase, contentServer: OpenDatabase): TestStorage => {
  const { changes, content, data } = createSqliteStores(contentServer.db, contentServer);
  return {
    ...createSqliteStores(app.db, app),
    contentServer: {
      changes,
      content,
      data,
      run: async (statement) => contentServer.db.run(statement),
    },
    rows: createTestRows(app.db),
    refusalIn,
  };
};

const useStorage = (start: (closing: AsyncDisposableStack) => Promise<TestStorage>) => {
  let storage: TestStorage | undefined;
  const closing = new AsyncDisposableStack();

  beforeAll(async () => {
    storage = await start(closing);
  });
  afterAll(async () => closing.disposeAsync());

  return () => {
    if (!storage) throw new Error("The test storage is only available inside tests");
    return storage;
  };
};

export const createMigratedFile = async (closing: AsyncDisposableStack) => {
  const folder = await mkdtemp(path.join(tmpdir(), "diorama-"));
  closing.defer(async () => rm(folder, { recursive: true }));
  const file = path.join(folder, "diorama.db");
  migrateFileToLatest(file);
  return file;
};

export const useSqliteFileStorage = () =>
  useStorage(async (closing) => {
    const file = await createMigratedFile(closing);
    const app = openSqliteFile(file);
    closing.defer(app.close);
    const content = openSqliteFile(file, { authorizer: authorizeContent });
    closing.defer(content.close);
    return createTestStorage(app, content);
  });

const worker = {
  name: "storage",
  compatibilityDate: "2026-12-01",
  env: { DB: { type: "d1", id: "diorama" } },
  manifest: {
    mainModule: "index.js",
    modules: { "index.js": { type: "esm", contents: "export default {}" } },
  },
} as const;

export const useD1Storage = () =>
  useStorage(async (closing) => {
    const miniflare = new Miniflare({ workers: [{ config: worker }] });
    closing.defer(async () => miniflare.dispose());
    const d1 = await miniflare.getD1Database("DB");
    const migrations = readMigrationFiles({ migrationsFolder });
    await d1.batch(migrations.flatMap(({ sql }) => sql.map((statement) => d1.prepare(statement))));
    const client = createD1Client(d1);
    // Miniflare refuses connections if there are too many at once.
    const requests = createConcurrencyQueue(20);
    const db = createDatabase({
      read: async (statement) => requests.run("d1", async () => client.read(statement)),
      batch: async (statements) => requests.run("d1", async () => client.batch(statements)),
    });
    return createTestStorage({ db }, { db });
  });
