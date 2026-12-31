import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import { migrateFileToLatest, migrationsFolder } from "./migrate.ts";

const script = `
  const { migrateFileToLatest } = await import(${JSON.stringify(import.meta.resolve("./migrate.ts"))});
  migrateFileToLatest(...process.argv.slice(1));
`;

it("applies each migration once when several processes start together, and keeps rows that refer to a rebuilt table", async () => {
  await using closing = new AsyncDisposableStack();
  const root = await mkdtemp(path.join(tmpdir(), "diorama-"));
  closing.defer(async () => rm(root, { recursive: true }));
  const file = path.join(root, "diorama.db");
  migrateFileToLatest(file);

  using database = new DatabaseSync(file);
  database.exec(`
    insert into users (id, name) values ('ada', 'Ada');
    insert into account_deletions (user_id, last_run_at) values ('ada', 1);
  `);

  const folder = path.join(root, "migrations");
  await cp(migrationsFolder, folder, { recursive: true });
  const next = path.join(folder, "29991231000000_next");
  await mkdir(next);
  await writeFile(
    path.join(next, "migration.sql"),
    `PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE new_users AS SELECT * FROM users;--> statement-breakpoint
DROP TABLE users;--> statement-breakpoint
CREATE TABLE users (id text primary key, email text, folded_email text, email_verified integer, name text, created_at integer, updated_at integer);--> statement-breakpoint
INSERT INTO users SELECT id, email, folded_email, email_verified, name, created_at, updated_at FROM new_users;--> statement-breakpoint
DROP TABLE new_users;--> statement-breakpoint
UPDATE account_deletions SET last_run_at = last_run_at + 1;`,
  );
  await Promise.all(
    Array.from({ length: 4 }, async () =>
      promisify(execFile)(process.execPath, [
        "--input-type=module",
        `--eval=${script}`,
        "--",
        file,
        folder,
      ]),
    ),
  );

  expect(database.prepare("select last_run_at from account_deletions").all()).toMatchObject([
    { last_run_at: 2 },
  ]);
}, 30_000);
