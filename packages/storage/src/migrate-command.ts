import { createDatabase } from "@diorama-server/storage-postgres/database";
import { migrateToLatest } from "@diorama-server/storage-postgres/migrate";
import { migrateFileToLatest } from "@diorama-server/storage-sqlite/migrate";

import { databaseLocationSchema } from "./database-location.ts";

const location = databaseLocationSchema.parse(process.env["DATABASE_URL"]);
if (location.type === "sqlite") {
  // Nobody else on the machine can read the file.
  process.umask(0o077);
  migrateFileToLatest(location.path);
} else {
  const db = createDatabase(location.url);
  try {
    await migrateToLatest(db);
  } finally {
    await db.$client.end();
  }
}
console.log("Migrations are up to date");
