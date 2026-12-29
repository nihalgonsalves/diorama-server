import { AsyncResource } from "node:async_hooks";

import { getLogger } from "@logtape/logtape";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient, type QueryConfig } from "pg";

const logger = getLogger(["diorama", "storage"]);

type OnConnect = Parameters<Pool["connect"]>[0];

/** `pg` runs a waiting query's callback in the async context of the query that released the connection. */
class ContextKeepingPool extends Pool {
  override connect(): Promise<PoolClient>;
  override connect(onConnect: OnConnect): void;
  override connect(onConnect?: OnConnect) {
    if (!onConnect) return super.connect();
    super.connect(AsyncResource.bind(onConnect));
    return undefined;
  }
}

const createPool = (connectionString: string) => {
  const pool = new ContextKeepingPool({
    connectionString,
    connectionTimeoutMillis: 30_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  // Node stops the process if an `error` event has no listener. The pool listens to a connection
  // only while the connection is idle. It replaces lost connections itself.
  pool.on("connect", (client) => {
    client.on("error", (error) => {
      logger.error("A database connection was lost", { error });
    });
  });
  pool.on("error", () => undefined);
  return pool;
};

export const createDatabase = (connectionString: string) =>
  drizzle({ client: createPool(connectionString) });

export type Database = ReturnType<typeof createDatabase>;

/** Closes a connection that doesn't answer in time, so that the next ping can use another. */
export const pingDatabase = async (db: Database) => {
  const query: QueryConfig & { query_timeout: number } = {
    text: "select 1",
    query_timeout: 3000,
  };
  await db.$client.query(query);
};

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
