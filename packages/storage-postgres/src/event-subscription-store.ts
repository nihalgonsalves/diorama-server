import type {
  DeliveryResult,
  EventSubscriptionStore,
} from "@diorama-server/core/events/subscription-store";
import { and, asc, count, eq, exists, gt, isNull, ne, sql } from "drizzle-orm";

import { expiresIn, isExpired, isLive, isUnleased, sameMembership } from "./columns.ts";
import type { Database } from "./database.ts";
import { now } from "./expressions.ts";
import { commentFeeds, eventSubscriptions as subscriptions } from "./schema.ts";

const released = { leaseId: null, leaseExpiresAt: null };

const healthy = { attempts: 0, nextAttemptAt: now, failedSince: null, lastError: null };

const changesFor = (result: DeliveryResult) => {
  if (result.type === "deferred") return { nextAttemptAt: expiresIn(result.retryAfter) };
  if (result.type !== "failed") {
    return {
      ...healthy,
      cursor: result.cursor,
      ...(result.type === "delivered" && { lastDeliveryAt: now }),
      ...(result.type === "dropped" && { lastError: result.error }),
    };
  }
  return {
    attempts: sql`${subscriptions.attempts} + 1`,
    lastError: result.error,
    failedSince: sql`coalesce(${subscriptions.failedSince}, ${now})`,
    ...(result.retryAfter === "suspend"
      ? { suspendedAt: now }
      : { nextAttemptAt: expiresIn(result.retryAfter) }),
  };
};

export const createPostgresEventSubscriptionStore = (db: Database): EventSubscriptionStore => {
  const isDue = () =>
    and(
      isLive(subscriptions.expiresAt),
      isNull(subscriptions.suspendedAt),
      isExpired(subscriptions.nextAttemptAt),
      isUnleased(subscriptions.leaseExpiresAt),
      exists(
        db
          .select({ seq: commentFeeds.seq })
          .from(commentFeeds)
          .where(
            and(
              eq(commentFeeds.dioramaId, subscriptions.dioramaId),
              gt(commentFeeds.seq, subscriptions.cursor),
            ),
          ),
      ),
    );

  return {
    hasVerified: async (user, url) => {
      const [found] = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
          and(
            sameMembership(subscriptions, user),
            eq(subscriptions.url, url),
            isLive(subscriptions.expiresAt),
          ),
        )
        .limit(1);
      return found !== undefined;
    },

    save: async ({ id, user, ...subscription }, { cursor, ttl, maxPerUser }) =>
      db.transaction(async (tx) => {
        const [others] = await tx
          .select({ count: count() })
          .from(subscriptions)
          .where(
            and(
              sameMembership(subscriptions, user),
              ne(subscriptions.id, id),
              isLive(subscriptions.expiresAt),
            ),
          );
        if ((others?.count ?? 0) >= maxPerUser) return { outcome: "too-many" as const };

        await tx
          .delete(subscriptions)
          .where(and(eq(subscriptions.id, id), isExpired(subscriptions.expiresAt)));
        const [live] = await tx
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.id, id))
          .for("update");
        const renewed = {
          ...subscription,
          expiresAt: expiresIn(ttl),
          ...(live?.suspendedAt && { ...healthy, suspendedAt: null }),
        };
        const [saved] = await tx
          .insert(subscriptions)
          .values({ id, ...user, cursor, ...renewed })
          .onConflictDoUpdate({ target: subscriptions.id, set: renewed })
          .returning({ expiresAt: subscriptions.expiresAt, cursor: subscriptions.cursor });
        if (!saved) throw new Error("Saving an event subscription returned no row");
        return {
          outcome: "saved" as const,
          ...saved,
          previous: live && {
            active: live.suspendedAt === null,
            lastDeliveryAt: live.lastDeliveryAt ?? undefined,
            lastError: live.lastError ?? undefined,
            failedSince: live.failedSince ?? undefined,
          },
        };
      }),

    delete: async (id) => {
      const deleted = await db
        .delete(subscriptions)
        .where(eq(subscriptions.id, id))
        .returning({ id: subscriptions.id });
      return deleted.length > 0 ? "deleted" : "not-found";
    },

    end: async ({ id, leaseId, grantId }) => {
      const ended = await db
        .delete(subscriptions)
        .where(
          and(
            eq(subscriptions.id, id),
            eq(subscriptions.leaseId, leaseId),
            eq(subscriptions.grantId, grantId),
          ),
        )
        .returning({ id: subscriptions.id });
      if (ended.length > 0) return "ended";
      await db
        .update(subscriptions)
        .set(released)
        .where(and(eq(subscriptions.id, id), eq(subscriptions.leaseId, leaseId)));
      return "superseded";
    },

    listForDiorama: async (dioramaId) => {
      const rows = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(eq(subscriptions.dioramaId, dioramaId), isDue()));
      return rows.map(({ id }) => id);
    },

    listDue: async (limit) => {
      const rows = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(isDue())
        .orderBy(asc(subscriptions.nextAttemptAt))
        .limit(limit);
      return rows.map(({ id }) => id);
    },

    claim: async (id, lease) => {
      const leaseId = crypto.randomUUID();
      const [row] = await db
        .update(subscriptions)
        .set({ leaseId, leaseExpiresAt: expiresIn(lease) })
        .where(and(eq(subscriptions.id, id), isDue()))
        .returning();
      if (!row) return { type: "busy-or-not-due" };
      const { userId, orgId, grantId, dioramaId, url, sealedSecret } = row;
      return {
        type: "claimed",
        delivery: {
          id,
          user: { userId, orgId },
          grantId,
          dioramaId,
          url,
          sealedSecret,
          leaseId,
          cursor: row.cursor,
          messageSalt: row.messageSalt,
          failedAttempts: row.attempts,
        },
      };
    },

    settle: async ({ id, leaseId }, result) => {
      const [settled] = await db
        .update(subscriptions)
        .set({ ...changesFor(result), ...released })
        .where(and(eq(subscriptions.id, id), eq(subscriptions.leaseId, leaseId)))
        .returning({ cursor: subscriptions.cursor, dioramaId: subscriptions.dioramaId });
      if (!settled) return "lease-lost";
      if (result.type === "failed" || result.type === "deferred") return "waiting";
      // After the lease ends: a comment that commits later than this finds the subscription free.
      const [feed] = await db
        .select({ seq: commentFeeds.seq })
        .from(commentFeeds)
        .where(eq(commentFeeds.dioramaId, settled.dioramaId));
      return (feed?.seq ?? 0) > settled.cursor ? "more-to-deliver" : "caught-up";
    },

    deleteExpired: async () => {
      await db.delete(subscriptions).where(isExpired(subscriptions.expiresAt));
    },
  };
};
