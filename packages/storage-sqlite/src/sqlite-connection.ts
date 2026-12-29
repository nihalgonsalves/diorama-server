import type { DatabaseSync } from "node:sqlite";

import type { Statement } from "./database.ts";

export const runOn = (connection: DatabaseSync, { sql, params }: Statement) => {
  const statement = connection.prepare(sql);
  statement.setReturnArrays(true);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Drizzle encodes parameters, and SQLite refuses others
  return statement.all(...(params as string[])) as unknown as unknown[][];
};
