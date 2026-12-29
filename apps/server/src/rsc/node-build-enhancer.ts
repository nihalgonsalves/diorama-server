import { glob, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, gzip } from "node:zlib";

type Build = (utils: unknown, options: { distDir: string }) => Promise<void>;

const serveScript = `import { fileURLToPath } from "node:url";

import { unstable_serverEntry } from "./server/index.js";

await unstable_serverEntry.listen(fileURLToPath(new URL("./public/", import.meta.url)));
`;

const compressAssets = async (assetsDir: string) => {
  const files = await Array.fromAsync(glob("**/*.{css,js,svg}", { cwd: assetsDir }));
  await Promise.all(
    files.map(async (file) => {
      const filePath = path.join(assetsDir, file);
      const content = await readFile(filePath);
      await Promise.all([
        promisify(brotliCompress)(content).then(async (body) => writeFile(`${filePath}.br`, body)),
        promisify(gzip)(content, { level: 9 }).then(async (body) =>
          writeFile(`${filePath}.gz`, body),
        ),
      ]);
    }),
  );
};

export default async function buildEnhancer(build: Build): Promise<Build> {
  return async (utils, options) => {
    await build(utils, options);
    await compressAssets(path.resolve(options.distDir, "public/assets"));
    await writeFile(path.resolve(options.distDir, "serve-node.js"), serveScript);
  };
}
