import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Unstable_RawConfig as WranglerConfig } from "wrangler";

export const writeConfigs = async (
  directory: string,
  configs: Record<string, WranglerConfig>,
): Promise<void> => {
  await mkdir(directory, { recursive: true });
  await Promise.all(
    Object.entries(configs).map(async ([name, config]) =>
      writeFile(path.join(directory, `${name}.json`), `${JSON.stringify(config, null, 2)}\n`),
    ),
  );
};
