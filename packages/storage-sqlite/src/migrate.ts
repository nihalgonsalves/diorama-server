import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/node-sqlite";
import { migrate } from "drizzle-orm/node-sqlite/migrator";

export const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));

const migrateLocked = (path: string, folder: string) => {
  // Rebuilding a table drops the old one, and foreign keys would then delete the rows that refer to it.
  using connection = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  connection.exec("pragma journal_mode = wal");
  migrate(drizzle({ client: connection }), { migrationsFolder: folder });
  const broken = connection.prepare("pragma foreign_key_check").all();
  if (broken.length > 0) throw new Error(`${broken.length} rows refer to rows that don't exist`);
};

/** Drizzle's migrator takes no lock, and needs the file itself unlocked. So this locks a file beside it. */
export const migrateFileToLatest = (path: string, folder = migrationsFolder) => {
  using lock = new DatabaseSync(`${path}.migrate-lock`, { timeout: 60_000 });
  lock.exec("begin exclusive");
  migrateLocked(path, folder);
};
