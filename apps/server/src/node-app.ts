import { createHealthChecks } from "@diorama-server/core/http/health-checks";
import { configureServerLogging } from "@diorama-server/logging/configure-logging";
import { createS3FileStore } from "@diorama-server/storage-s3/file-store";
import { openStorage } from "@diorama-server/storage/open-storage";
import { startTelemetry } from "@diorama-server/telemetry/start-telemetry";
import { compress } from "hono/compress";

import { createAppDependencies } from "./app-dependencies.ts";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createSmtpSender } from "./email/smtp-sender.ts";
import type { PageRenderer } from "./http/pages.ts";
import { logger } from "./logger.ts";
import { undiciTransport } from "./oauth/undici-transport.ts";
import { createInProcessScheduler } from "./webhooks/in-process-scheduler.ts";

const cleanupInterval = Temporal.Duration.from({ minutes: 10 });

const connect = async () => {
  const config = loadConfig();
  const telemetry = await startTelemetry("diorama-server", config.telemetry);
  configureServerLogging(config.nodeEnv, telemetry.logSinks);
  const { stores, ping, close: closeStorage } = openStorage(config.database);
  const deliveries = createInProcessScheduler();
  const resources = new AsyncDisposableStack();
  resources.use(telemetry);
  resources.defer(closeStorage);
  const close = async () => resources.disposeAsync();
  const closeInBackground = () => {
    close().catch((error: unknown) => {
      logger.error("Closing the app's connections failed", { error });
    });
  };
  // `waku dev` runs this module again when it or a module it imports changes.
  import.meta.hot?.dispose(closeInBackground);

  try {
    const { deleteExpired, ...dependencies } = await createAppDependencies({
      config,
      stores,
      files: createS3FileStore(config.s3),
      deliveryScheduler: deliveries.scheduler,
      transport: undiciTransport(config.egressProxy),
      sendEmail: config.email && createSmtpSender(config.email),
    });
    // So that a wrong provider setting fails the start.
    await Promise.all(dependencies.mode.providers.map(async ({ connect: reach }) => reach()));
    resources.use(deliveries.start(dependencies.webhookDeliveries));
    const cleanup = setInterval(() => {
      void deleteExpired();
    }, cleanupInterval.total("milliseconds")).unref();
    resources.defer(() => {
      clearInterval(cleanup);
    });
    return {
      close,
      config,
      dependencies: { ...dependencies, healthChecks: createHealthChecks(ping) },
    };
  } catch (error) {
    closeInBackground();
    throw error;
  }
};

let connected: ReturnType<typeof connect> | undefined;

export const createNodeApp = async (pageRenderer: PageRenderer) => {
  connected ??= connect().catch((error: unknown) => {
    connected = undefined;
    throw error;
  });
  const { close, config, dependencies } = await connected;
  return {
    close,
    config,
    app: createApp({ ...dependencies, pageRenderer, compressResponses: compress() }),
  };
};
