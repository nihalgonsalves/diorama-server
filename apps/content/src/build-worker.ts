import { fileURLToPath } from "node:url";

import { build } from "vite";

await build({
  configFile: false,
  logLevel: "warn",
  resolve: { conditions: ["workerd", "worker", "module", "import", "production"] },
  ssr: { target: "webworker", noExternal: true },
  build: {
    ssr: fileURLToPath(new URL("workers-app.ts", import.meta.url)),
    outDir: fileURLToPath(new URL("../dist-workers", import.meta.url)),
    emptyOutDir: true,
    target: "es2024",
    minify: false,
    rolldownOptions: { external: [/^node:/] },
  },
});
