import { glob, readFile, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

import { PGlite } from "@electric-sql/pglite";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";

const packages = new URL("../packages/", import.meta.url);

const readMigrations = async (storage: string) => {
  const folder = new URL(`${storage}/migrations/`, packages);
  const files = await Array.fromAsync(glob("*/migration.sql", { cwd: folder }));
  return Promise.all(files.toSorted().map(async (file) => readFile(new URL(file, folder), "utf8")));
};

const writeSchema = async (storage: string, schema: string) =>
  writeFile(
    new URL(`${storage}/schema.sql`, packages),
    `-- Generated from the migrations by dev/database-schemas.ts. Run pnpm codegen.\n\n${schema.trim()}\n`,
  );

const dumpPostgres = async () => {
  await using database = await PGlite.create();
  for (const migration of await readMigrations("storage-postgres")) {
    // oxlint-disable-next-line no-await-in-loop -- each migration builds on the last
    await database.exec(migration);
  }
  const file = await pgDump({
    pg: database,
    args: ["--schema-only", "--no-owner", "--no-tablespaces", "--no-table-access-method"],
  });
  const dump = await file.text();
  return dump
    .slice(
      dump.indexOf("--\n-- Name: "),
      dump.lastIndexOf("--\n-- PostgreSQL database dump complete"),
    )
    .replaceAll(/^--\n-- Name: .*\n--\n/gm, "")
    .replaceAll(/\n{3,}/g, "\n\n");
};

const dumpSqlite = async () => {
  using database = new DatabaseSync(":memory:");
  for (const migration of await readMigrations("storage-sqlite")) database.exec(migration);
  const objects = database
    .prepare(
      `select sql from sqlite_schema
      order by type = 'view', tbl_name, type <> 'table', type, name`,
    )
    .all();
  return objects.flatMap(({ sql }) => (typeof sql === "string" ? [`${sql};`] : [])).join("\n\n");
};

await writeSchema("storage-postgres", await dumpPostgres());
await writeSchema("storage-sqlite", await dumpSqlite());
