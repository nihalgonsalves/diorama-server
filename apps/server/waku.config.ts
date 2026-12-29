import { workerFiles } from "@diorama-server/storage-sqlite/worker-files";
import { pandacss } from "@pandacss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "waku/config";

// Read by `waku dev` alone: the built server reads its configuration in src/config.ts.
const appUrl = URL.parse(process.env["APP_URL"] ?? "");

export default defineConfig({
  vite: {
    environments: {
      rsc: {
        build: {
          rolldownOptions: {
            input: workerFiles,
            // Native, so it can't be bundled. Piscina works without it.
            external: ["@napi-rs/nice"],
          },
        },
      },
    },
    plugins: [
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
