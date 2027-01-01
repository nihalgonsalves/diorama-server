import { defineConfig, devices } from "@playwright/test";

import { stacks } from "./src/stack.ts";

/** Takes the docs' screenshots, in the single stack. */
export default defineConfig({
  forbidOnly: true,
  // The pictures share the same people.
  workers: 1,
  use: { ignoreHTTPSErrors: true, baseURL: stacks.single.appUrl.href },
  reporter: "list",
  projects: [
    { name: "single-stack", testDir: "tests", testMatch: "single.setup.ts" },
    {
      name: "screenshots",
      testDir: "screenshots",
      testMatch: "*.screenshots.ts",
      dependencies: ["single-stack"],
      use: {
        ...devices["Desktop Chrome"],
        // Playwright's own 2x setting draws cross-origin frames at half their size.
        viewport: null,
        deviceScaleFactor: undefined,
        launchOptions: { args: ["--window-size=1280,900", "--force-device-scale-factor=2"] },
        contextOptions: { reducedMotion: "reduce" },
      },
    },
  ],
});
