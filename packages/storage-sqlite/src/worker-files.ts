import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const piscina = createRequire(import.meta.url).resolve("piscina");

/** A bundle must keep these as separate files. Piscina loads `worker.js` from its own folder. */
export const workerFiles = {
  "query-worker": fileURLToPath(new URL("query-worker.ts", import.meta.url)),
  worker: path.join(path.dirname(piscina), "worker.js"),
};
