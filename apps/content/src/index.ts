import { createContentReader } from "@diorama-server/core/content/content-access";
import { closeOnSignal } from "@diorama-server/core/http/close-on-signal";
import { createHealthChecks } from "@diorama-server/core/http/health-checks";
import { configureServerLogging } from "@diorama-server/logging/configure-logging";
import { createS3FileStore } from "@diorama-server/storage-s3/file-store";
import { openContentStorage } from "@diorama-server/storage/open-storage";
import { startTelemetry } from "@diorama-server/telemetry/start-telemetry";
import { serve } from "@hono/node-server";

import { createContentApp } from "./app.ts";
import { createBrowserAssets } from "./browser-assets.ts";
import { loadConfig } from "./config.ts";
import { createGrantCookieSealer } from "./grant-cookie.ts";
import { logger } from "./logger.ts";
import { createMemoryRequestLimiter } from "./request-limiter.ts";
import { answerUnreadableRequests } from "./unreadable-requests.ts";

const config = loadConfig();
const telemetry = await startTelemetry("diorama-content", config.telemetry);
configureServerLogging(config.nodeEnv, telemetry.logSinks);
const { stores, ping, close } = openContentStorage(config.database);
const browserAssets = createBrowserAssets({ reload: config.nodeEnv === "development" });
// Fails at startup, not on the first request, if the browser build is missing.
await browserAssets();

const app = createContentApp({
  config,
  reader: createContentReader({ content: stores.content, files: createS3FileStore(config.s3) }),
  grants: createGrantCookieSealer(config.contentSecrets),
  browserAssets,
  data: stores.data,
  changes: stores.changes,
  healthChecks: createHealthChecks(ping),
  requestLimiter: createMemoryRequestLimiter(),
});

const server = serve({ fetch: app.fetch, port: config.port }, () => {
  logger.info("Listening", {
    dioramas: `*.${config.contentUrl.host}`,
    embed: config.embedUrl.origin,
  });
});
answerUnreadableRequests(server);
closeOnSignal(server, async () => {
  await close();
  await telemetry[Symbol.asyncDispose]();
});
