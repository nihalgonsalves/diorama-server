import { readFile, writeFile } from "node:fs/promises";

import { projectLine } from "../apps/server/src/shared/positioning.ts";

const replaceLine = async (path: string, line: RegExp, replacement: string) => {
  const file = new URL(`../${path}`, import.meta.url);
  const text = await readFile(file, "utf8");
  if (!line.test(text)) throw new Error(`${path} has no line for the project's description`);
  await writeFile(file, text.replace(line, replacement));
};

await replaceLine("README.md", /(?<=^# diorama-server\n\n)\*\*.+\*\*$/m, `**${projectLine}**`);
await replaceLine(
  "apps/server/content/docs/index.mdx",
  /^description: .+$/m,
  `description: ${projectLine}`,
);
