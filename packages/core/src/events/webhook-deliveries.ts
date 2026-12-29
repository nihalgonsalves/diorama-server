import { z } from "zod";

import type { OrgMember, OrgUser } from "../auth/principal.ts";
import { sha256Hex } from "../crypto/digest.ts";
import { utf8 } from "../crypto/encoding.ts";
import { generateSecret, secretsEqual } from "../crypto/secrets.ts";
import { jsonCodec } from "../json-codec.ts";

import type { CommentEvent } from "./comment-event-store.ts";
import type { DeliveryJob, DeliveryScheduler } from "./delivery-scheduler.ts";
import type { ReadAsGrant } from "./read-as-grant.ts";
import { signWebhook } from "./standard-webhooks.ts";
import type {
  ClaimedDelivery,
  DeliveryResult,
  EventSubscriptionStore,
} from "./subscription-store.ts";
import type { WebhookError, WebhookSender } from "./webhook-sender.ts";

export type WebhookPorts = {
  send: WebhookSender;
  /** Separate, so that people who subscribe can't use up the capacity for deliveries. */
  sendVerification: WebhookSender;
  /** Secrets are stored encrypted, and open only for the subscription that they were sealed for. */
  secrets: {
    seal: (subscriptionId: string, secret: string) => Promise<string>;
    open: (
      subscriptionId: string,
      sealed: string,
    ) => Promise<{ type: "opened"; secret: string } | { type: "unreadable" }>;
  };
  bodies: {
    event: (principal: OrgMember, event: CommentEvent) => string;
    accessEnded: () => string;
    verification: (challenge: string) => string;
  };
};

const lease = Temporal.Duration.from({ minutes: 1 });

const retryDelays = [{ seconds: 5 }, { seconds: 30 }, { minutes: 2 }, { minutes: 5 }].map((delay) =>
  Temporal.Duration.from(delay),
);

const maxDeliveriesPerJob = 20;

/** Workers stop a job after 30 seconds, and the last delivery can take 10. */
const maxJobTime = Temporal.Duration.from({ seconds: 15 });

const maxSubscriptionsPerJob = 5;

const capacityDelay = Temporal.Duration.from({ seconds: 5 });

const maxDuePerSweep = 100;

/** 410 refuses this event alone, and 413 says that it is too large. Neither may be sent again. */
const refusedForGood: ReadonlySet<number> = new Set([410, 413]);

// Strict, so that an endpoint that repeats whole requests doesn't pass.
const challengeAnswerSchema = jsonCodec(z.strictObject({ challenge: z.string() }));

const errorOfStatus = (status: number): WebhookError => (status >= 500 ? "http_5xx" : "http_4xx");

const isSuccess = (status: number) => status >= 200 && status < 300;

/** Retries after each delay in turn. When the delays run out, a 4xx drops the comment and any other error suspends the subscription. */
const failed = (
  { failedAttempts }: ClaimedDelivery,
  error: WebhookError,
  cursor: number,
): DeliveryResult => {
  const delay = retryDelays[failedAttempts];
  if (delay) return { type: "failed", error, retryAfter: delay };
  return error === "http_4xx"
    ? { type: "dropped", error, cursor }
    : { type: "failed", error, retryAfter: "suspend" };
};

const postWith =
  (sender: WebhookSender) =>
  async (
    { id, url, user }: { id: string; url: string; user: OrgUser | undefined },
    { secret, messageId, body }: { secret: string; messageId: string; body: string },
  ) => {
    const bytes = utf8.encode(body);
    return sender({
      url: new URL(url),
      sentFor: user && `${user.orgId} ${user.userId}`,
      body: bytes,
      headers: {
        "content-type": "application/json",
        "x-mcp-subscription-id": id,
        ...(await signWebhook(secret, messageId, Temporal.Now.instant(), bytes)),
      },
    });
  };

export const createWebhookDeliveries = ({
  readAsGrant,
  subscriptions,
  scheduler,
  webhooks: { send, sendVerification, secrets, bodies },
}: {
  readAsGrant: ReadAsGrant;
  subscriptions: EventSubscriptionStore;
  scheduler: DeliveryScheduler;
  webhooks: WebhookPorts;
}) => {
  const post = postWith(send);
  const postVerification = postWith(sendVerification);

  const scheduleDelivery = async (subscriptionId: string, at?: Temporal.Instant) =>
    scheduler.schedule({ kind: "subscription", subscriptionId }, at);

  const settle = async (delivery: ClaimedDelivery, result: DeliveryResult) => {
    const settled = await subscriptions.settle(delivery, result);
    if (settled === "waiting" && "retryAfter" in result && result.retryAfter !== "suspend") {
      await scheduleDelivery(delivery.id, Temporal.Now.instant().add(result.retryAfter));
    }
    return settled;
  };

  const deliverClaimed = async (delivery: ClaimedDelivery) => {
    const opened = await secrets.open(delivery.id, delivery.sealedSecret);
    const read = await readAsGrant(delivery, delivery.cursor, 1);
    if (read.type === "access-ended") {
      const ended = await subscriptions.end(delivery);
      if (ended === "ended" && opened.type === "opened") {
        // Once per subscription, and never sent again, so a person's cap doesn't apply.
        await post(
          { ...delivery, user: undefined },
          {
            secret: opened.secret,
            messageId: `msg_terminated_${crypto.randomUUID()}`,
            body: bodies.accessEnded(),
          },
        );
      }
      return ended;
    }
    const [event] = read.events;
    if (!event) return settle(delivery, { type: "nothing-to-send", cursor: read.position });
    if (opened.type === "unreadable") {
      // The spec has no error for this, and nothing was sent. The client's next refresh brings a new secret.
      return settle(delivery, {
        type: "failed",
        error: "connection_refused",
        retryAfter: "suspend",
      });
    }

    const { principal } = read;
    const messageId = `msg_${await sha256Hex(utf8.encode(`${delivery.messageSalt} ${event.seq}`))}`;
    const answer = await post(delivery, {
      secret: opened.secret,
      messageId,
      body: bodies.event(principal, event),
    });
    if (answer.outcome === "at-capacity") {
      return settle(delivery, { type: "deferred", retryAfter: capacityDelay });
    }
    if (answer.outcome === "unreachable") {
      return settle(delivery, failed(delivery, answer.error, event.seq));
    }
    if (isSuccess(answer.status)) {
      return settle(delivery, { type: "delivered", cursor: event.seq });
    }
    if (refusedForGood.has(answer.status)) {
      return settle(delivery, { type: "dropped", error: "http_4xx", cursor: event.seq });
    }
    return settle(delivery, failed(delivery, errorOfStatus(answer.status), event.seq));
  };

  const deliver = async (subscriptionId: string) => {
    const stopAt = Temporal.Now.instant().add(maxJobTime);
    for (let count = 0; count < maxDeliveriesPerJob; count += 1) {
      if (Temporal.Instant.compare(Temporal.Now.instant(), stopAt) >= 0) break;
      // oxlint-disable-next-line no-await-in-loop -- one delivery at a time, in order
      const claimed = await subscriptions.claim(subscriptionId, lease);
      if (claimed.type !== "claimed") return;
      // oxlint-disable-next-line no-await-in-loop -- one delivery at a time, in order
      const settled = await deliverClaimed(claimed.delivery);
      // The store released a superseded subscription's lease. Claim it again, for the grant that subscribed since.
      if (settled !== "more-to-deliver" && settled !== "superseded") return;
    }
    await scheduleDelivery(subscriptionId);
  };

  const scheduleAll = async (subscriptionIds: string[]) => {
    await Promise.all(
      subscriptionIds.map(async (subscriptionId) => scheduleDelivery(subscriptionId)),
    );
  };

  return {
    scheduleDelivery,

    verify: async (target: {
      id: string;
      url: string;
      user: OrgUser;
      secret: string;
    }): Promise<
      { type: "verified" } | { type: "at-capacity" } | { type: "failed"; error: WebhookError }
    > => {
      const challenge = generateSecret();
      const answer = await postVerification(target, {
        secret: target.secret,
        messageId: `msg_verification_${crypto.randomUUID()}`,
        body: bodies.verification(challenge),
      });
      if (answer.outcome === "at-capacity") return { type: "at-capacity" };
      if (answer.outcome === "unreachable") return { type: "failed", error: answer.error };
      if (!isSuccess(answer.status)) return { type: "failed", error: errorOfStatus(answer.status) };
      const echoed = challengeAnswerSchema.safeParse(answer.body ?? "").data?.challenge ?? "";
      return secretsEqual(challenge, echoed)
        ? { type: "verified" }
        : { type: "failed", error: "challenge_failed" };
    },

    /** Safe to run twice, or at the same time, for the same job. */
    handle: async (job: DeliveryJob) => {
      if (job.kind === "subscription") {
        await deliver(job.subscriptionId);
        return;
      }
      const subscriptionIds = await subscriptions.listForDiorama(job.dioramaId);
      const settled = await Promise.allSettled([
        ...subscriptionIds.slice(0, maxSubscriptionsPerJob).map(deliver),
        scheduleAll(subscriptionIds.slice(maxSubscriptionsPerJob)),
      ]);
      const errors = settled
        .filter((result) => result.status === "rejected")
        .map(({ reason }): unknown => reason);
      if (errors.length > 0) throw new AggregateError(errors, "Some deliveries failed");
    },

    sweep: async () => {
      await scheduleAll(await subscriptions.listDue(maxDuePerSweep));
    },
  };
};

export type WebhookDeliveries = ReturnType<typeof createWebhookDeliveries>;
