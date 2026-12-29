import { deleteAbandonedFiles } from "@diorama-server/core/dioramas/file-deletions";
import { createHealthChecks } from "@diorama-server/core/http/health-checks";
import type { OrgStore } from "@diorama-server/core/orgs/org-store";
import { createServices } from "@diorama-server/core/services";
import { configureServerLogging } from "@diorama-server/logging/configure-logging";
import { createS3FileStore } from "@diorama-server/storage-s3/file-store";
import { openStorage } from "@diorama-server/storage/open-storage";
import { runJobAndLogFailure } from "@diorama-server/telemetry/spans";
import { startTelemetry } from "@diorama-server/telemetry/start-telemetry";

import { createApp } from "./app.ts";
import { loadConfig, type ModeConfig } from "./config.ts";
import type { PageRenderer } from "./http/pages.ts";
import { logger } from "./logger.ts";
import { createHostedMode } from "./modes/hosted/hosted-mode.ts";
import type { Mode } from "./modes/mode.ts";
import { createSingleMode } from "./modes/single/single-mode.ts";
import { connectProviders, type IdentityProviders } from "./oauth/providers.ts";
import { createSafeJsonFetcher } from "./oauth/safe-fetch.ts";
import { createInProcessScheduler } from "./webhooks/in-process-scheduler.ts";
import { createWebhookPorts } from "./webhooks/ports.ts";

const admissionIn = async (config: ModeConfig, orgs: OrgStore) => {
  switch (config.kind) {
    case "single":
      return createSingleMode(config, orgs);
    case "hosted":
      return createHostedMode(orgs);
    default:
      return config satisfies never;
  }
};

export const createMode = async (
  config: ModeConfig,
  orgs: OrgStore,
  providers: IdentityProviders,
): Promise<Mode> => ({ ...(await admissionIn(config, orgs)), providers });

const connect = async () => {
  const config = loadConfig();
  const telemetry = await startTelemetry("diorama-server", config.telemetry);
  configureServerLogging(config.nodeEnv, telemetry.logSinks);
  const { stores, ping, close: closeStorage } = openStorage(config.database);
  const files = createS3FileStore(config.s3);
  const deliveries = createInProcessScheduler();
  const services = createServices({
    ...stores,
    files,
    deliveryScheduler: deliveries.scheduler,
    webhooks: createWebhookPorts(config),
  });
  const cleanupInterval = Temporal.Duration.from({ minutes: 10 });
  const cleanup = setInterval(() => {
    void runJobAndLogFailure("delete expired entries", async () =>
      Promise.all([
        stores.oauth.deleteExpired(),
        stores.sessions.deleteExpired(),
        stores.content.deleteExpired(),
        stores.drafts.deleteExpired(),
        stores.eventSubscriptions.deleteExpired(),
        deleteAbandonedFiles({ dioramas: stores.dioramas, files }).then((errors) => {
          for (const error of errors) logger.error("Deleting a diorama's files failed", { error });
        }),
      ]),
    );
  }, cleanupInterval.total("milliseconds")).unref();
  const resources = new AsyncDisposableStack();
  resources.use(telemetry);
  resources.defer(closeStorage);
  resources.use(deliveries.start(services.webhookDeliveries));
  resources.defer(() => {
    clearInterval(cleanup);
  });
  const close = async () => resources.disposeAsync();
  const closeInBackground = () => {
    close().catch((error: unknown) => {
      logger.error("Closing the app's connections failed", { error });
    });
  };
  // `waku dev` runs this module again when it or a module it imports changes.
  import.meta.hot?.dispose(closeInBackground);

  const mode = await connectProviders(config.publicUrl, config.mode.providers)
    .then(async (providers) => createMode(config.mode, stores.orgs, providers))
    .catch((error: unknown) => {
      closeInBackground();
      throw error;
    });

  return {
    close,
    config,
    mode,
    orgs: stores.orgs,
    store: stores.oauth,
    members: stores.members,
    providerCheckStore: stores.providerChecks,
    sessions: stores.sessions,
    ...services,
    healthChecks: createHealthChecks(ping),
    fetchClientMetadata: createSafeJsonFetcher({
      egressProxy: config.egressProxy,
      maxBytes: 5 * 1024,
      timeoutMs: 5_000,
      maxInFlight: 20,
      maxInFlightPerHost: 10,
      maxInFlightPerSentFor: 2,
    }),
  };
};

let connected: ReturnType<typeof connect> | undefined;

export const createNodeApp = async (pageRenderer: PageRenderer) => {
  connected ??= connect().catch((error: unknown) => {
    connected = undefined;
    throw error;
  });
  const { close, ...deps } = await connected;
  return {
    close,
    config: deps.config,
    app: createApp({
      ...deps,
      pageRenderer,
    }),
  };
};
