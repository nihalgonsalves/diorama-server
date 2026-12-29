import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { createDatabase, type Statement } from "./database.ts";
import { startQueryPool } from "./query-pool.ts";
import { runOn } from "./sqlite-connection.ts";

const busyTimeout = Temporal.Duration.from({ seconds: 10 });

const defaultQueryTimeout = Temporal.Duration.from({ seconds: 5 });

type Authorizer = Parameters<DatabaseSync["setAuthorizer"]>[0];

export const openSqliteFile = (
  path: string,
  {
    authorizer = null,
    queryTimeout = defaultQueryTimeout,
  }: { authorizer?: Authorizer; queryTimeout?: Temporal.Duration } = {},
) => {
  const url = pathToFileURL(path);
  // Refuses a missing file, which only the migrations create.
  url.searchParams.set("mode", "rw");
  const connection = new DatabaseSync(url, { timeout: busyTimeout.total("milliseconds") });
  connection.exec("pragma synchronous = full");
  connection.setAuthorizer(authorizer);
  const run = (statement: Statement) => runOn(connection, statement);
  const db = createDatabase({
    read: async (statement) => run(statement),
    batch: async (statements) => {
      connection.exec("begin immediate");
      try {
        const results = statements.map(run);
        connection.exec("commit");
        return results;
      } catch (error) {
        if (connection.isTransaction) connection.exec("rollback");
        throw error;
      }
    },
  });
  const pool = startQueryPool(path, queryTimeout);
  const close = async () => {
    await pool.close();
    connection.close();
  };
  return { db, queries: pool.queries, connection, close };
};
