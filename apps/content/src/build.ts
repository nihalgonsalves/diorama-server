import { fileURLToPath } from "node:url";

import { build, type InlineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const browserDir = (path: string) => fileURLToPath(new URL(`../browser/${path}`, import.meta.url));
const outDir = (path: string) => fileURLToPath(new URL(`../build/${path}`, import.meta.url));

const watch = process.argv.includes("--watch");

const shared: InlineConfig = {
  configFile: false,
  logLevel: "warn",
  build: { watch: watch ? {} : null, emptyOutDir: true, target: "es2024" },
};

/** Single file: its CSP allows only hashed inline scripts. */
const frame: InlineConfig = {
  ...shared,
  root: browserDir("frame"),
  base: "./",
  plugins: [viteSingleFile()],
  build: { ...shared.build, outDir: outDir("frame") },
};

const runtime: InlineConfig = {
  ...shared,
  root: browserDir("runtime"),
  build: {
    ...shared.build,
    outDir: outDir("runtime"),
    lib: {
      entry: browserDir("runtime/index.ts"),
      formats: ["iife"],
      name: "dioramaRuntime",
      fileName: () => "runtime.v1.js",
    },
  },
};

await Promise.all([build(frame), build(runtime)]);
