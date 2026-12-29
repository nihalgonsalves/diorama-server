import { workerFiles } from "@diorama-server/storage-sqlite/worker-files";
import { pandacss } from "@pandacss/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fumadocsMdx } from "fumadocs-mdx/vite";
import { defineConfig } from "waku/config";

// Read by `waku dev` alone: the built server reads its configuration in src/config.ts.
const appUrl = URL.parse(process.env["APP_URL"] ?? "");

const isForWorkers = process.env["DIORAMA_PLATFORM"] === "workers";

export default defineConfig({
  ...(isForWorkers && { distDir: "dist-workers" }),
  vite: {
    ...(isForWorkers && {
      resolve: {
        alias: { "#platform-adapter": `${import.meta.dirname}/src/rsc/workers-adapter.ts` },
      },
    }),
    environments: {
      rsc: {
        build: {
          rolldownOptions: {
            ...(!isForWorkers && { input: workerFiles }),
            // Native, so it can't be bundled. Piscina works without it.
            external: ["@napi-rs/nice", ...(isForWorkers ? [/^node:/] : [])],
          },
        },
      },
    },
    plugins: [
      fumadocsMdx({ macro: { include: ["src/docs/source.ts"] } }),
      tailwindcss(),
      pandacss({ transform: true }),
      // Replaces Waku's own React plugin. The compiler only runs in the browser's environment.
      react({ compiler: true }),
    ],
    server: {
      // The view's build: the server rereads it in dev (src/mcp/view-resource.ts).
      watch: { ignored: ["**/build/**"] },
      ...(appUrl
        ? {
            // Behind Caddy or the tunnel, on the app's own host.
            allowedHosts: [appUrl.hostname],
            ws: { clientPort: Number(appUrl.port || 443) },
          }
        : {}),
    },
  },
});
