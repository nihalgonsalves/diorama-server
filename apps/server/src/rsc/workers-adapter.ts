import type {
  ExecutionContext,
  MessageBatch,
  ScheduledController,
} from "@cloudflare/workers-types";
import type { DeliveryJob } from "@diorama-server/core/events/delivery-scheduler";
import { runJobAndLogFailure } from "@diorama-server/telemetry/spans";
import { unstable_createServerEntryAdapter as createServerEntryAdapter } from "waku/adapter-builders";

import { logger } from "../logger.ts";
import { type AppBindings, startedApp } from "../workers-app.ts";

/** Must match a cron trigger in apps/workers/src/workers.ts. */
const sweepCron = "* * * * *";

/** Clients can send their own `x-forwarded-for`, but Cloudflare always sets `cf-connecting-ip`. */
const withClientAddress = (request: Request) => {
  const headers = new Headers(request.headers);
  headers.set("x-forwarded-for", request.headers.get("cf-connecting-ip") ?? "");
  return new Request(request, { headers });
};

export const platformAdapter = createServerEntryAdapter(
  ({ processRequest, processBuild, config }) => {
    const fetchApp = async (request: Request, env: AppBindings) => {
      const { app } = await startedApp(env, processRequest);
      return app.fetch(withClientAddress(request));
    };
    /** Without `waitUntil`, Cloudflare stops a request partway when its client leaves. */
    const fetchToTheEnd = async (request: Request, env: AppBindings, ctx: ExecutionContext) => {
      const response = fetchApp(request, env);
      ctx.waitUntil(response);
      return response;
    };

    return {
      fetch: fetchApp,
      build: processBuild,
      buildOptions: { distDir: config.distDir },
      defaultExport: {
        fetch: fetchToTheEnd,
        scheduled: async ({ cron }: ScheduledController, env: AppBindings) => {
          const { deleteExpired, deliveries } = await startedApp(env, processRequest);
          await (cron === sweepCron
            ? runJobAndLogFailure("sweep comment events", deliveries.sweep)
            : deleteExpired());
        },
        queue: async ({ messages }: MessageBatch<DeliveryJob>, env: AppBindings) => {
          const { deliveries } = await startedApp(env, processRequest);
          await Promise.all(
            messages.map(async (message) => {
              try {
                await deliveries.handle(message.body);
                message.ack();
              } catch (error) {
                logger.error("Delivering comment events failed", { error });
                message.retry();
              }
            }),
          );
        },
      },
    };
  },
);
