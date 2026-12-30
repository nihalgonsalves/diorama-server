import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { pandacss } from "@pandacss/vite";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const { values: options } = parseArgs({
  options: {
    "out-dir": {
      type: "string",
      default: fileURLToPath(new URL("../../build", import.meta.url)),
    },
  },
});

/** Single file because hosts cache views. Runs before the server's build, which imports the result. */
await build({
  configFile: false,
  root: fileURLToPath(new URL("../browser/view/", import.meta.url)),
  base: "./",
  plugins: [
    pandacss({
      transform: true,
      cwd: fileURLToPath(new URL("../..", import.meta.url)),
      configPath: "panda.view.config.ts",
    }),
    react({ compiler: true }),
    viteSingleFile(),
  ],
  logLevel: "warn",
  build: {
    outDir: join(options["out-dir"], "view"),
    // In development, the server may read the last build during this one.
    emptyOutDir: false,
    target: "es2024",
  },
});
