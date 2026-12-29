import { defineConfig } from "cf/config";
import { z } from "zod";

import { readDeployment } from "./src/deployment.ts";
import { workerName, workers } from "./src/workers.ts";

export default defineConfig(async ({ mode }) => {
  const deployment = await readDeployment(z.string().parse(process.env["DIORAMA_DEPLOYMENT"]));
  return { worker: workers(deployment, process.env["COMMIT_SHA"])[workerName.parse(mode)] };
});
