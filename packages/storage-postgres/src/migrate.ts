import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

import type { Database } from "./database.ts";

export const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));
const migrationLockId = 7_461_726_574;

/** Drizzle's migrator takes no lock, so replicas starting together queue on an advisory lock. */
export const migrateToLatest = async (db: Database) => {
  const client = await db.$client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [migrationLockId]);
    try {
      await migrate(drizzle({ client }), { migrationsFolder });
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [migrationLockId]);
    }
  } finally {
    client.release();
  }
};
