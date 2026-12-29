import { test as setup } from "@playwright/test";

import { buildHost, startStack } from "../src/stack.ts";

setup("start the single-org stack", async () => {
  // Builds the server's image on the first run.
  setup.setTimeout(15 * 60_000);
  await Promise.all([buildHost(), startStack("single")]);
});
