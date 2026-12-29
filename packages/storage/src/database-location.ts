import { fileURLToPath } from "node:url";

import { postgresUrlSchema } from "@diorama-server/storage-postgres/database-url";
import { z } from "zod";

const message =
  "DATABASE_URL must be postgres://… for Postgres, or file:/// and an absolute path, without options, for SQLite";

export const databaseLocationSchema = z
  .union(
    [
      postgresUrlSchema.transform((url) => ({ type: "postgres" as const, url })),
      z
        .url({ protocol: /^file$/ })
        .regex(/^file:\/\/\/[^?#]+$/)
        .transform((url) => ({ type: "sqlite" as const, path: fileURLToPath(url) })),
    ],
    { error: message },
  )
  .describe("Postgres connection URL or absolute SQLite file URL. Also required by `migrate`.");

export type DatabaseLocation = z.infer<typeof databaseLocationSchema>;
