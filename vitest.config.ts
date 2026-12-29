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
            ".claude/**",
            "packages/storage-sqlite/**",
          ],
          setupFiles,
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
          name: "d1",
          include: ["packages/storage-tests/**/*.test.ts"],
          setupFiles,
          provide: { storage: "d1" },
          // After the others: each file starts a server of its own.
          sequence: { groupOrder: 1 },
          hookTimeout: 60_000,
          testTimeout: 20_000,
        },
      },
    ],
  },
});
