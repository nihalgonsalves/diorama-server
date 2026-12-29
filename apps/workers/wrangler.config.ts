import { defineWranglerConfig } from "wrangler/experimental-config";

import { builds, workerName } from "./src/workers.ts";

export default defineWranglerConfig(({ mode }) => builds[workerName.parse(mode)]);
