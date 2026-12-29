import { test as setup } from "@playwright/test";

import { startStack } from "../src/stack.ts";

setup("start the hosted stack", async () => {
  // Builds the server's image on the first run.
  setup.setTimeout(15 * 60_000);
  await startStack("hosted");
});
