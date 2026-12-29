import type { Queue, RateLimit, SendEmail } from "@cloudflare/workers-types";
import type {
  DeliveryJob,
  DeliveryScheduler,
} from "@diorama-server/core/events/delivery-scheduler";
import { configureServerLogging } from "@diorama-server/logging/configure-logging";
import {
  createR2FileStore,
  type FileBindings,
} from "@diorama-server/storage-cloudflare/file-store";
import {
  createCloudflareStores,
  type StorageBindings,
} from "@diorama-server/storage-cloudflare/stores";
import { defineMiddleware } from "hono/handler";

import { createAppDependencies } from "./app-dependencies.ts";
import { createApp } from "./app.ts";
import { type Config, parseConfig } from "./config.ts";
import { createCloudflareSender } from "./email/cloudflare-sender.ts";
import type { PageRenderer } from "./http/pages.ts";
import { fetchTransport } from "./oauth/fetch-transport.ts";

type Assets = { fetch: (url: string) => Promise<Response> };

export type AppBindings = StorageBindings &
  FileBindings & {
    ASSETS: Assets;
    DELIVERIES: Queue<DeliveryJob>;
    OAUTH_RATE_LIMIT: RateLimit;
    EMAIL?: SendEmail;
  };

const maxQueueDelay = Temporal.Duration.from({ hours: 24 });

const queueScheduler = (queue: Queue<DeliveryJob>): DeliveryScheduler => ({
  schedule: async (job, at) => {
    const seconds = at ? Math.ceil(Temporal.Now.instant().until(at).total("seconds")) : 0;
    // The sweep delivers jobs that are due after the longest queue delay.
    const delaySeconds = Math.min(Math.max(0, seconds), maxQueueDelay.total("seconds"));
    await queue.send(job, { contentType: "json", delaySeconds });
  },
});

const serveAssets = (assets: Assets) =>
  defineMiddleware(async (c, next) => {
    const { ok, body, headers } = await assets.fetch(c.req.url);
    if (!ok) return next();
    const contentType = headers.get("content-type") ?? "application/octet-stream";
    // Built files are named by their content.
    const cacheControl = "public, max-age=31536000, immutable";
    return new Response(body, {
      headers: { "content-type": contentType, "cache-control": cacheControl },
    });
  });

const emailSenderIn = ({ EMAIL }: AppBindings, { emailFrom }: Config) => {
  if (!emailFrom) return undefined;
  if (!EMAIL) throw new Error("ORG_MODE=hosted needs the EMAIL binding");
  return createCloudflareSender(EMAIL, emailFrom);
};

const start = async (env: AppBindings, render: PageRenderer["render"]) => {
  const config = parseConfig(env);
  configureServerLogging(config.nodeEnv, []);
  const { deleteExpired, ...dependencies } = await createAppDependencies({
    config,
    stores: createCloudflareStores(env),
    files: createR2FileStore(env),
    deliveryScheduler: queueScheduler(env.DELIVERIES),
    transport: fetchTransport,
    sendEmail: emailSenderIn(env, config),
  });
  return {
    app: createApp({
      ...dependencies,
      pageRenderer: { render, assets: serveAssets(env.ASSETS) },
      oauthRateLimit: env.OAUTH_RATE_LIMIT,
      healthChecks: {},
    }),
    deleteExpired,
    deliveries: dependencies.webhookDeliveries,
  };
};

let started: Awaited<ReturnType<typeof start>> | undefined;

/** Requests don't share a start: on Workers, one can't wait for another's I/O. */
export const startedApp = async (env: AppBindings, render: PageRenderer["render"]) => {
  started ??= await start(env, render);
  return started;
};
