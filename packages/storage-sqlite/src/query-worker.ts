import { DatabaseSync } from "node:sqlite";

import { authorizeContent } from "./content-authorizer.ts";
import type { Statement } from "./database.ts";
import { runOn } from "./sqlite-connection.ts";

export type QueryTask = Statement & { path: string; timeoutMs: number };

/** Bundlers give a dynamically imported module its own file: this is how the pool finds it. */
export const url = import.meta.url;

let connection: DatabaseSync | undefined;
let endsAt = 0;

const connect = (path: string) => {
  const opened = new DatabaseSync(path, { readOnly: true });
  opened.setAuthorizer(authorizeContent);
  opened.function("is_in_time", () => {
    if (performance.now() >= endsAt) throw new Error("The query took too long");
    return 1;
  });
  return opened;
};

/** @public Piscina calls this by its name. */
export const runQuery = ({ path, timeoutMs, ...statement }: QueryTask) => {
  connection ??= connect(path);
  endsAt = performance.now() + timeoutMs;
  return runOn(connection, statement);
};
