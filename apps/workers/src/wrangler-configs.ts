import { CloudflareConfigSchema, convertToWranglerConfig } from "@cloudflare/config";
import type { WorkerConfig } from "cf/config";
import type { Unstable_RawConfig as WranglerConfig } from "wrangler";

import type { Deployment } from "./deployment.ts";
import {
  builds,
  common,
  migrationsDirectory,
  migrationsPattern,
  type WorkerName,
  workers,
} from "./workers.ts";

const localConfig = (worker: WorkerConfig) =>
  convertToWranglerConfig(CloudflareConfigSchema.parse({ worker }));

export const frontConfig = (name: string, entrypoint: string): WranglerConfig =>
  localConfig({ ...common, name, entrypoint });

export const wranglerConfigs = (deployment: Deployment): Record<WorkerName, WranglerConfig> => {
  const configs = workers(deployment);
  const app = localConfig(configs.app);
  const storage = localConfig(configs.storage);
  for (const db of storage.d1_databases ?? []) {
    db.migrations_dir = migrationsDirectory;
    db.migrations_pattern = migrationsPattern;
  }
  return {
    storage,
    content: { ...localConfig(configs.content), no_bundle: builds.content.noBundle },
    app: {
      ...app,
      no_bundle: builds.app.noBundle,
      rules: builds.app.rules,
      assets: { ...app.assets, directory: builds.app.assetsDirectory },
    },
  };
};
