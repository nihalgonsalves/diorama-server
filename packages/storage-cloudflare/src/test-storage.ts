import path from "node:path";

import type { D1PreparedStatement } from "@cloudflare/workers-types";
import type { TestStorage } from "@diorama-server/core/testing";
import { createD1Client } from "@diorama-server/storage-sqlite/d1";
import { createDatabase } from "@diorama-server/storage-sqlite/database";
import { migrationsFolder } from "@diorama-server/storage-sqlite/migrate";
import { createTestStorage, useStarted } from "@diorama-server/storage-sqlite/test-storage";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

import { createCloudflareStores, type StorageBindings } from "./stores.ts";

const bundle = async (entry: string) => {
  const { outputFiles } = await build({
    entryPoints: [path.join(import.meta.dirname, entry)],
    bundle: true,
    format: "esm",
    target: "es2024",
    conditions: ["workerd", "worker", "import"],
    external: ["cloudflare:*", "node:*"],
    write: false,
  });
  const [output] = outputFiles;
  if (!output) throw new Error("The Worker's bundle is empty");
  return output.text;
};

type WorkerOptions = Extract<
  ConstructorParameters<typeof Miniflare>[0],
  { workers: unknown }
>["workers"][number];

export const startWorker = async (
  closing: AsyncDisposableStack,
  entry: string,
  config: Pick<WorkerOptions["config"], "name" | "env" | "exports">,
) => {
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          compatibilityDate: "2026-12-01",
          compatibilityFlags: ["nodejs_compat"],
          ...config,
          manifest: {
            mainModule: "index.js",
            modules: { "index.js": { type: "esm", contents: await bundle(entry) } },
          },
        },
      },
    ],
  });
  closing.defer(async () => miniflare.dispose());
  return miniflare;
};

/**
 * Miniflare sends a batch's statements by address without referencing them, so garbage collection
 * can free them before the batch arrives, which fails with `false == true`.
 */
const holdStatementsDuringBatches = (db: StorageBindings["DB"]): StorageBindings["DB"] => {
  const held = new Set<D1PreparedStatement[]>();
  return {
    prepare: (sql) => db.prepare(sql),
    batch: async <Row>(statements: D1PreparedStatement[]) => {
      held.add(statements);
      try {
        return await db.batch<Row>(statements);
      } finally {
        held.delete(statements);
      }
    },
  };
};

const bindingsOf = async (miniflare: Miniflare): Promise<StorageBindings> => ({
  DB: holdStatementsDuringBatches(await miniflare.getD1Database("DB")),
  DIORAMAS: await miniflare.getDurableObjectNamespace("DIORAMAS"),
  CHANGE_RELAYS: await miniflare.getDurableObjectNamespace("CHANGE_RELAYS"),
});

export const startStorage = async (closing: AsyncDisposableStack) => {
  const miniflare = await startWorker(closing, "testing-worker.ts", {
    name: "storage",
    env: {
      DB: { type: "d1", id: "diorama" },
      DIORAMAS: { type: "durable-object", worker: "storage", exportName: "TestDiorama" },
      CHANGE_RELAYS: { type: "durable-object", worker: "storage", exportName: "ChangeRelay" },
    },
    exports: {
      TestDiorama: { type: "durable-object", storage: "sqlite" },
      ChangeRelay: { type: "durable-object", storage: "sqlite" },
    },
  });
  const bindings = await bindingsOf(miniflare);
  const migrations = readMigrationFiles({ migrationsFolder });
  await bindings.DB.batch(
    migrations.flatMap(({ sql }) => sql.map((statement) => bindings.DB.prepare(statement))),
  );
  const askTestDiorama = async (dioramaId: string, command: string) =>
    (await bindings.DIORAMAS.getByName(dioramaId).fetch(`http://storage/${command}`, {})).text();
  /** The request that crashes the object fails too. */
  const crash = async (dioramaId: string) =>
    askTestDiorama(dioramaId, "crash").then(
      () => {
        throw new Error("The object didn't crash");
      },
      () => undefined,
    );
  return { miniflare, bindings, askTestDiorama, crash };
};

export const createCloudflareTestStorage = ({
  bindings,
}: Pick<Awaited<ReturnType<typeof startStorage>>, "bindings">): TestStorage => {
  const db = createDatabase(createD1Client(bindings.DB));
  const sqlite = createTestStorage({ db }, { db });
  const stores = createCloudflareStores(bindings);
  const { changes, content, data } = stores;
  return {
    ...sqlite,
    ...stores,
    contentServer: { ...sqlite.contentServer, changes, content, data },
  };
};

export const useDurableObjectStorage = () =>
  useStarted(async (closing) => createCloudflareTestStorage(await startStorage(closing)));
