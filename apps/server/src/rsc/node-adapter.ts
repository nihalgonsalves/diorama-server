import { closeOnSignal } from "@diorama-server/core/http/close-on-signal";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";
import { unstable_createServerEntryAdapter as createServerEntryAdapter } from "waku/adapter-builders";

import { logger } from "../logger.ts";
import { createNodeApp } from "../node-app.ts";

export const platformAdapter = createServerEntryAdapter(
  ({ processRequest, processBuild, config }) => {
    let devApp: Promise<Hono> | undefined;

    return {
      fetch: async (request: Request, ...args: unknown[]) => {
        devApp ??= createNodeApp({ render: processRequest }).then(
          ({ app }) => app,
          (error: unknown) => {
            devApp = undefined;
            throw error;
          },
        );
        return (await devApp).fetch(request, ...args);
      },
      build: processBuild,
      buildOptions: { distDir: config.distDir },
      buildEnhancers: ["/src/rsc/node-build-enhancer.ts"],
      // Connects first, so a bad configuration fails at startup.
      listen: async (assetsDir: string) => {
        const assets = serveStatic({
          root: assetsDir,
          precompressed: true,
          // Built files are named by their content.
          onFound: (_path, c) => {
            c.header("cache-control", "public, max-age=31536000, immutable");
          },
        });
        const {
          config: appConfig,
          app,
          close,
        } = await createNodeApp({ render: processRequest, assets });
        const server = serve({ fetch: app.fetch, port: appConfig.port }, () => {
          logger.info("Listening", { app: appConfig.publicUrl.href, mcp: appConfig.mcpUrl.href });
        });
        closeOnSignal(server, close);
      },
    };
  },
);
