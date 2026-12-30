import { fileURLToPath } from "node:url";

import { contentRequestLimit } from "@diorama-server/core/content/request-limit";
import { bindings, exports, triggers, type WorkerConfig } from "cf/config";
import { z } from "zod";

import { type Deployment, providerSecretName } from "./deployment.ts";

export const workerName = z.enum(["storage", "content", "app"]);
export type WorkerName = z.infer<typeof workerName>;

const pathOf = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
export const migrationsDirectory = pathOf("packages/storage-sqlite/migrations");
export const migrationsPattern = `${migrationsDirectory}/*/migration.sql`;

export const builds = {
  storage: {},
  content: { noBundle: true },
  app: {
    noBundle: true,
    assetsDirectory: pathOf("apps/server/dist-workers/public"),
    rules: [{ type: "ESModule" as const, globs: ["**/*.js"] }],
  },
};

export const common = {
  compatibilityDate: "2026-12-01",
  compatibilityFlags: ["nodejs_compat", "fetch_redirect_error"],
  workersDev: false,
  previewUrls: false,
  // Request URLs can hold tokens.
  observability: { enabled: true, logs: { invocationLogs: false }, traces: { enabled: false } },
};

const textBindings = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, bindings.text(value)]));

export const workers = (
  deployment: Deployment,
  commitSha?: string,
): Record<WorkerName, WorkerConfig> => {
  const { namePrefix, files, appSettings } = deployment;
  const storageName = `${namePrefix}-storage`;
  const deliveries = `${namePrefix}-deliveries`;
  const email = appSettings["EMAIL_FROM"];
  const viewFontOrigins = appSettings["VIEW_FONT_ORIGINS"];
  const DB = bindings.d1({ name: namePrefix, id: deployment.databaseId });
  const site = {
    ...textBindings({
      NODE_ENV: "production",
      APP_URL: deployment.appUrl,
      CONTENT_URL: deployment.contentUrl,
      PAGE_SOURCES: deployment.pageSources,
      ...(viewFontOrigins !== undefined && { VIEW_FONT_ORIGINS: viewFontOrigins }),
      ...(deployment.objectLocation !== undefined && {
        DIORAMA_LOCATION: deployment.objectLocation,
      }),
    }),
    DB,
    FILES: bindings.r2({
      name: files.bucket,
      ...(files.jurisdiction !== undefined && { jurisdiction: files.jurisdiction }),
    }),
    DIORAMAS: bindings.durableObject({ worker: storageName, exportName: "Diorama" }),
    CHANGE_RELAYS: bindings.durableObject({ worker: storageName, exportName: "ChangeRelay" }),
  };
  return {
    storage: {
      ...common,
      name: storageName,
      entrypoint: pathOf("packages/storage-cloudflare/src/worker.ts"),
      env: { DB },
      exports: {
        Diorama: exports.durableObject({ storage: "sqlite" }),
        ChangeRelay: exports.durableObject({ storage: "sqlite" }),
      },
      limits: { cpuMs: 5000 },
    },
    content: {
      ...common,
      name: `${namePrefix}-content`,
      entrypoint: pathOf("apps/content/dist-workers/workers-app.js"),
      triggers: [
        triggers.fetch({
          pattern: `*.${new URL(deployment.contentUrl).hostname}/*`,
          zone: deployment.contentZone,
        }),
      ],
      env: {
        ...site,
        CONTENT_SECRET: bindings.secret(),
        CONTENT_RATE_LIMIT: bindings.rateLimit({
          namespace: deployment.contentRateLimitNamespace,
          simple: {
            limit: contentRequestLimit.requests,
            period: contentRequestLimit.periodSeconds,
          },
        }),
      },
    },
    app: {
      ...common,
      name: `${namePrefix}-app`,
      entrypoint: pathOf("apps/server/dist-workers/server/worker.js"),
      compatibilityFlags: [
        ...common.compatibilityFlags,
        // Fetches of client-chosen URLs on our own zones take the public route.
        "global_fetch_strictly_public",
        "queue_consumer_no_wait_for_wait_until",
      ],
      domains: [new URL(deployment.appUrl).hostname],
      assets: { runWorkerFirst: true, htmlHandling: "none" },
      triggers: [
        // A Worker can have six requests waiting for an answer, and one job can need five.
        triggers.queue({ name: deliveries, maxBatchSize: 1, maxBatchTimeout: 0 }),
        triggers.scheduled({ schedule: "* * * * *" }),
        triggers.scheduled({ schedule: "*/10 * * * *" }),
      ],
      env: {
        ...textBindings(appSettings),
        ...(commitSha !== undefined && { COMMIT_SHA: bindings.text(commitSha) }),
        [providerSecretName(deployment)]: bindings.secret(),
        ...site,
        TRUSTED_PROXY_HOPS: bindings.text("1"),
        EGRESS_PROXY: bindings.text("none"),
        SERVER_SECRET: bindings.secret(),
        ASSETS: bindings.assets(),
        DELIVERIES: bindings.queue({ name: deliveries }),
        OAUTH_RATE_LIMIT: bindings.rateLimit({
          namespace: deployment.oauthRateLimitNamespace,
          simple: { limit: deployment.oauthRequestsPerMinute, period: 60 },
        }),
        ...(email !== undefined && {
          EMAIL: bindings.sendEmail({ allowedSenderAddresses: [email] }),
        }),
      },
    },
  };
};
