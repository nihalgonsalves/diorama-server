import type { DioramaAccess } from "../auth/authorization.ts";
import { orgUserOf, type Principal } from "../auth/principal.ts";
import type { ChangeFeed } from "../changes/change-feed.ts";
import { watchChanges } from "../changes/watch.ts";
import { sha256Hex } from "../crypto/digest.ts";
import { utf8 } from "../crypto/encoding.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";

import type { CommentEvent, CommentEventStore } from "./comment-event-store.ts";
import type { ReadAsGrant } from "./read-as-grant.ts";
import type { EventSubscriptionStore } from "./subscription-store.ts";
import type { WebhookDeliveries, WebhookPorts } from "./webhook-deliveries.ts";

const maxSubscriptionsPerUser = 100;

const subscriptionTtl = {
  min: Temporal.Duration.from({ minutes: 5 }),
  default: Temporal.Duration.from({ hours: 1 }),
  max: Temporal.Duration.from({ hours: 24 }),
};

const streamPageSize = 50;

export type StartFrom = {
  cursor: number | "now";
  maxAge: Temporal.Duration | undefined;
};

const grantedTtl = (suggested: Temporal.Duration | "none" | undefined) => {
  if (suggested === undefined) return subscriptionTtl.default;
  if (suggested === "none") return subscriptionTtl.max;
  if (Temporal.Duration.compare(suggested, subscriptionTtl.min) < 0) return subscriptionTtl.min;
  if (Temporal.Duration.compare(suggested, subscriptionTtl.max) > 0) return subscriptionTtl.max;
  return suggested;
};

/** Reads new comments on a diorama for one MCP grant, leaving out comments written through that grant. */
export const createCommentEventService = ({
  dioramas,
  commentEvents,
  readAsGrant,
  changes,
  subscriptions,
  deliveries,
  webhooks: { secrets },
}: {
  dioramas: DioramaStore;
  commentEvents: CommentEventStore;
  readAsGrant: ReadAsGrant;
  changes: ChangeFeed;
  subscriptions: EventSubscriptionStore;
  deliveries: WebhookDeliveries;
  webhooks: Pick<WebhookPorts, "secrets">;
}) => {
  const startOf = async (access: DioramaAccess<"read_comments">, { cursor, maxAge }: StartFrom) => {
    const head = await commentEvents.head(access);
    if (cursor === "now") return { position: head, truncated: false };
    if (cursor > head) return { position: head, truncated: true };
    const oldest =
      maxAge === undefined
        ? 0
        : await commentEvents.positionBefore(access, Temporal.Now.instant().subtract(maxAge));
    return { position: Math.max(cursor, oldest), truncated: oldest > cursor };
  };

  return ({ principal, grantId }: { principal: Principal; grantId: string }) => {
    const getAllowed = dioramaAuthorizer(dioramas, principal);

    const subscriptionIdOf = async (dioramaId: string, url: string) => {
      const key = JSON.stringify([principal.orgId, principal.id, url, dioramaId]);
      return `sub_${(await sha256Hex(utf8.encode(key))).slice(0, 32)}`;
    };

    return {
      poll: async (dioramaId: string, { limit, ...from }: StartFrom & { limit: number }) => {
        const access = await getAllowed(dioramaId, "read_comments");
        if (access.outcome !== "allowed") return access;
        const { position, truncated } = await startOf(access, from);
        return {
          outcome: "read" as const,
          truncated,
          ...(await commentEvents.readAfter(access, position, { exceptByGrant: grantId, limit })),
        };
      },

      start: async (dioramaId: string, from: StartFrom) => {
        const access = await getAllowed(dioramaId, "read_comments");
        if (access.outcome !== "allowed") return access;
        return { outcome: "started" as const, ...(await startOf(access, from)) };
      },

      /** Runs until disposed. After `onAccessEnded`, it sends nothing more. */
      follow: (
        dioramaId: string,
        position: number,
        {
          onEvent,
          onPosition,
          onAccessEnded,
          onError,
        }: {
          onEvent: (event: CommentEvent) => Promise<void>;
          onPosition: (position: number) => void;
          onAccessEnded: () => void;
          onError: (error: unknown) => void;
        },
      ) => {
        let current = position;
        let ended = false;
        const readPage = async () => {
          const page = await readAsGrant({ grantId, dioramaId }, current, streamPageSize);
          if (page.type === "access-ended") {
            ended = true;
            onAccessEnded();
            return "read-all" as const;
          }
          for (const event of page.events) {
            // oxlint-disable-next-line no-await-in-loop -- sent in order
            await onEvent(event);
            current = event.seq;
          }
          current = page.position;
          onPosition(current);
          return page.hasMore ? ("more" as const) : ("read-all" as const);
        };
        return watchChanges({
          changes,
          dioramaId,
          topic: "comments",
          followsAccess: true,
          refresh: async (signal) => {
            if (ended) return;
            // oxlint-disable-next-line no-await-in-loop -- each page starts after the last
            while (!signal.aborted && (await readPage()) === "more");
          },
          onError,
        });
      },

      subscribe: async (
        dioramaId: string,
        {
          url,
          secret,
          ttl,
          ...from
        }: StartFrom & {
          url: string;
          secret: string;
          ttl: Temporal.Duration | "none" | undefined;
        },
      ) => {
        const access = await getAllowed(dioramaId, "read_comments");
        if (access.outcome !== "allowed") return access;
        const id = await subscriptionIdOf(dioramaId, url);
        const user = orgUserOf(principal);
        if (!(await subscriptions.hasVerified(user, url))) {
          const verified = await deliveries.verify({ id, url, user, secret });
          if (verified.type === "at-capacity") return { outcome: "at-capacity" as const };
          if (verified.type === "failed") {
            return { outcome: "endpoint-failed" as const, error: verified.error };
          }
        }
        const { position, truncated } = await startOf(access, from);
        const saved = await subscriptions.save(
          { id, user, grantId, dioramaId, url, sealedSecret: await secrets.seal(id, secret) },
          { cursor: position, ttl: grantedTtl(ttl), maxPerUser: maxSubscriptionsPerUser },
        );
        if (saved.outcome === "too-many") {
          return { outcome: "too-many" as const, max: maxSubscriptionsPerUser };
        }
        // The subscription is saved, and the sweep delivers to it if this fails.
        await deliveries.scheduleDelivery(id).catch(() => undefined);
        return {
          ...saved,
          outcome: "subscribed" as const,
          id,
          truncated: saved.previous === undefined && truncated,
        };
      },

      /** Needs no access to the diorama: people can always stop what they started. */
      unsubscribe: async (dioramaId: string, url: string) =>
        subscriptions.delete(await subscriptionIdOf(dioramaId, url)),
    };
  };
};

export type CommentEventService = ReturnType<ReturnType<typeof createCommentEventService>>;
