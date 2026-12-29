import { Client } from "pg";
import { afterAll, beforeAll, inject, vi } from "vitest";

import { createDatabase, type Database } from "./database.ts";
import { migrateToLatest } from "./migrate.ts";

const withAdminClient = async <T>(adminUrl: string, run: (client: Client) => Promise<T>) => {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
};

const databaseUrl = (adminUrl: string, database: string) => {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  return url.href;
};

const contentLogin = { user: "diorama_content_test", password: "diorama_content_test" };

/** A login with the content server's privileges only; roles are cluster-wide and may exist. */
const ensureContentLogin = async (client: Client) =>
  client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${contentLogin.user}') THEN
        CREATE ROLE ${contentLogin.user} LOGIN PASSWORD '${contentLogin.password}' IN ROLE diorama_content;
      END IF;
    -- Test workers race to create the shared login.
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END
    $$`);

const available = (database: Database | undefined) => {
  if (!database) throw new Error("The test database is only available inside tests");
  return database;
};

const uniqueName = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

const createNamedDatabase = async (adminUrl: string, name: string, template = "template1") =>
  withAdminClient(adminUrl, async (client) =>
    client.query(`CREATE DATABASE ${name} TEMPLATE ${template}`),
  );

const dropDatabase = async (adminUrl: string, name: string) =>
  withAdminClient(adminUrl, async (client) =>
    client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`),
  );

export const createTemplateDatabase = async (adminUrl: string) => {
  const templateDatabase = uniqueName("template");
  await createNamedDatabase(adminUrl, templateDatabase);
  const db = createDatabase(databaseUrl(adminUrl, templateDatabase));
  try {
    await migrateToLatest(db);
  } finally {
    await db.$client.end();
  }
  await withAdminClient(adminUrl, ensureContentLogin);
  return {
    templateDatabase,
    drop: async () => dropDatabase(adminUrl, templateDatabase),
  };
};

export const useTestDatabase = () => {
  const adminUrl = inject("postgresUrl");
  const templateDatabase = inject("postgresTemplateDatabase");
  const name = uniqueName("test");
  let db: Database | undefined;
  let contentDb: Database | undefined;

  beforeAll(async () => {
    await createNamedDatabase(adminUrl, name, templateDatabase);
    db = createDatabase(databaseUrl(adminUrl, name));
    const contentUrl = new URL(databaseUrl(adminUrl, name));
    contentUrl.username = contentLogin.user;
    contentUrl.password = contentLogin.password;
    contentDb = createDatabase(contentUrl.href);
  });

  afterAll(async () => {
    await Promise.all([db?.$client.end(), contentDb?.$client.end()]);
    await dropDatabase(adminUrl, name);
  });

  return Object.assign(() => available(db), { asContentServer: () => available(contentDb) });
};

export type { Database } from "./database.ts";

export const waitForBlockedQuery = async (db: Database, atLeast = 1) =>
  vi.waitFor(async () => {
    const { rowCount } = await db.$client.query(
      "select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
    );
    if ((rowCount ?? 0) < atLeast) throw new Error(`Only ${rowCount} queries wait for a lock`);
  });
