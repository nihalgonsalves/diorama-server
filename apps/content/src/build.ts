import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { build, type InlineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const browserDir = (path: string) => fileURLToPath(new URL(`../browser/${path}`, import.meta.url));

const { values: options } = parseArgs({
  options: {
    watch: { type: "boolean", default: false },
    "out-dir": { type: "string", default: fileURLToPath(new URL("../build", import.meta.url)) },
  },
});

const shared: InlineConfig = {
  configFile: false,
  logLevel: "warn",
  build: { watch: options.watch ? {} : null, emptyOutDir: true, target: "es2024" },
};

/** Single file: its CSP allows only hashed inline scripts. */
const frame: InlineConfig = {
  ...shared,
  root: browserDir("frame"),
  base: "./",
  plugins: [viteSingleFile()],
  build: { ...shared.build, outDir: join(options["out-dir"], "frame") },
};

const runtime: InlineConfig = {
  ...shared,
  root: browserDir("runtime"),
  build: {
    ...shared.build,
    outDir: join(options["out-dir"], "runtime"),
    lib: {
      entry: browserDir("runtime/index.ts"),
      formats: ["iife"],
      name: "dioramaRuntime",
      fileName: () => "runtime.v1.js",
    },
  },
};

await Promise.all([build(frame), build(runtime)]);
