import type { WebhookPorts } from "@diorama-server/core/events/webhook-deliveries";
import type { WebhookSender } from "@diorama-server/core/events/webhook-sender";
import { z } from "zod";

import { createSealer } from "../auth/sealer.ts";
import type { Config } from "../config.ts";
import { createSafeRequester, type OutboundTransport } from "../oauth/safe-fetch.ts";
import { webhookBodies } from "../shared/comment-events.ts";

import { createWebhookSender } from "./sender.ts";

export const senderOver = (transport: OutboundTransport) =>
  createWebhookSender(
    createSafeRequester({
      transport,
      maxBytes: 5 * 1024,
      timeoutMs: 10_000,
      maxInFlight: 20,
      maxInFlightPerHost: 10,
      maxInFlightPerSentFor: 2,
    }),
  );

export const createWebhookPorts = (
  config: Pick<Config, "publicUrl" | "serverSecrets">,
  createSender: () => WebhookSender,
): WebhookPorts => {
  const sealer = createSealer(
    config.serverSecrets,
    "webhook secrets",
    z.object({ secret: z.string() }),
  );
  return {
    send: createSender(),
    sendVerification: createSender(),
    secrets: {
      seal: async (subscriptionId, secret) => sealer.seal(subscriptionId, { secret }),
      open: async (subscriptionId, sealed) => {
        const opened = await sealer.open(subscriptionId, sealed);
        return opened.type === "opened"
          ? { type: "opened", secret: opened.payload.secret }
          : opened;
      },
    },
    bodies: webhookBodies(config),
  };
};
