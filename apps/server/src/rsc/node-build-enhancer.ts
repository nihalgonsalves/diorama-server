import { writeFile } from "node:fs/promises";
import path from "node:path";

type Build = (utils: unknown, options: { distDir: string }) => Promise<void>;

const serveScript = `import { fileURLToPath } from "node:url";

import { unstable_serverEntry } from "./server/index.js";

await unstable_serverEntry.listen(fileURLToPath(new URL("./public/", import.meta.url)));
`;

export default async function buildEnhancer(build: Build): Promise<Build> {
  return async (utils, options) => {
    await build(utils, options);
    await writeFile(path.resolve(options.distDir, "serve-node.js"), serveScript);
  };
}
