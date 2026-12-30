import { fileURLToPath } from "node:url";

import { configDefaults, defineConfig } from "vitest/config";

const setupFiles = fileURLToPath(new URL("./test/setup.ts", import.meta.url));

export default defineConfig({
  test: {
    globalSetup: fileURLToPath(new URL("./test/global-setup.ts", import.meta.url)),
    projects: [
      {
        test: {
          name: "postgres",
          exclude: [
            ...configDefaults.exclude,
            "e2e/**",
            ".agents/**",
            ".claude/**",
            "packages/storage-sqlite/**",
            "packages/storage-cloudflare/**",
          ],
          setupFiles,
          // Vitest empties other stylesheets, even imported as text.
          css: { include: /\/tokens\.css/ },
          provide: { storage: "postgres" },
        },
      },
      {
        test: {
          name: "sqlite",
          include: [
            "packages/{storage-tests,storage-sqlite}/**/*.test.ts",
            "apps/content/src/content.test.ts",
          ],
          setupFiles,
          provide: { storage: "sqlite" },
        },
      },
      {
        test: {
          name: "durable-object",
          include: ["packages/{storage-tests,storage-cloudflare}/src/**/*.test.ts"],
          setupFiles,
          provide: { storage: "durable-object" },
          sequence: { groupOrder: 1 },
          hookTimeout: 60_000,
          testTimeout: 60_000,
        },
      },
    ],
  },
});
