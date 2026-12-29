import { writeFile } from "node:fs/promises";

/** The Workers runtime reads each export of the main module as an entrypoint. Rolldown's main module has other exports. */
await writeFile(
  new URL("../../dist-workers/server/worker.js", import.meta.url),
  'export { default } from "./index.js";\n',
);
