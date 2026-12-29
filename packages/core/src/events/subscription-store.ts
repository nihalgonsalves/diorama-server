import type { OrgUser } from "../auth/principal.ts";

import type { WebhookError } from "./webhook-sender.ts";

export type SubscriptionTarget = { id: string; user: OrgUser; dioramaId: string; url: string };

export type EventSubscription = SubscriptionTarget & { grantId: string; sealedSecret: string };

export type DeliveryStatus = {
  active: boolean;
  lastDeliveryAt: Temporal.Instant | undefined;
  lastError: WebhookError | undefined;
  failedSince: Temporal.Instant | undefined;
};

export type ClaimedDelivery = EventSubscription & {
  leaseId: string;
  cursor: number;
  messageSalt: string;
  failedAttempts: number;
};

export type DeliveryResult =
  | { type: "delivered" | "nothing-to-send"; cursor: number }
  | { type: "dropped"; cursor: number; error: WebhookError }
  | { type: "deferred"; retryAfter: Temporal.Duration }
  | { type: "failed"; error: WebhookError; retryAfter: Temporal.Duration | "suspend" };

/** Deliveries hold a lease, so that one runs at a time for a subscription, on any instance. */
export type EventSubscriptionStore = {
  hasVerified: (user: OrgUser, url: string) => Promise<boolean>;
  /** Starts at `cursor` unless the subscription is live. A live one keeps its position, and resumes if suspended. */
  save: (
    subscription: EventSubscription,
    options: { cursor: number; ttl: Temporal.Duration; maxPerUser: number },
  ) => Promise<
    | {
        outcome: "saved";
        expiresAt: Temporal.Instant;
        cursor: number;
        previous: DeliveryStatus | undefined;
      }
    | { outcome: "too-many" }
  >;
  delete: (id: string) => Promise<"deleted" | "not-found">;
  /** `superseded` deletes nothing and releases the lease: the client has subscribed again, or another delivery took over. */
  end: (delivery: ClaimedDelivery) => Promise<"ended" | "superseded">;

  listForDiorama: (dioramaId: string) => Promise<string[]>;
  /** Subscriptions with comments after their cursor whose next attempt is due. */
  listDue: (limit: number) => Promise<string[]>;
  claim: (
    id: string,
    lease: Temporal.Duration,
  ) => Promise<{ type: "claimed"; delivery: ClaimedDelivery } | { type: "busy-or-not-due" }>;
  /** Ends the lease. `lease-lost` changes nothing: another delivery has taken over. */
  settle: (
    delivery: ClaimedDelivery,
    result: DeliveryResult,
  ) => Promise<"caught-up" | "more-to-deliver" | "waiting" | "lease-lost">;

  deleteExpired: () => Promise<void>;
};
