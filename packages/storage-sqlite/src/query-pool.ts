import { sql } from "drizzle-orm";
import { Piscina } from "piscina";

import { maxQueries } from "./data-queries.ts";
import { createDatabase, type Queries } from "./database.ts";
import type * as QueryWorker from "./query-worker.ts";

const idleTimeout = Temporal.Duration.from({ minutes: 1 });

/** Nothing outside a query can stop it, not even ending its thread, so queries check the time themselves. */
export const startQueryPool = (path: string, timeout: Temporal.Duration) => {
  const pool = new Piscina<QueryWorker.QueryTask, unknown[][]>({
    minThreads: 0,
    maxThreads: maxQueries,
    idleTimeout: idleTimeout.total("milliseconds"),
    env: {},
    execArgv: [],
  });
  let running = new AbortController();
  // Without this, a worker that can't start ends the server, and its query never settles.
  pool.on("error", (cause) => {
    running.abort(new Error("A query worker failed", { cause }));
    running = new AbortController();
  });
  const timeoutMs = timeout.total("milliseconds");
  const db = createDatabase({
    read: async (statement) => {
      const { url } = await import("./query-worker.ts");
      return pool.run(
        { ...statement, path, timeoutMs },
        {
          filename: url,
          name: "runQuery" satisfies keyof typeof QueryWorker,
          signal: running.signal,
        },
      );
    },
    batch: async () => {
      throw new Error("The query pool only reads");
    },
  });
  const queries: Queries = { db, isInTime: sql`is_in_time()` };
  return { queries, close: async () => pool.destroy() };
};
