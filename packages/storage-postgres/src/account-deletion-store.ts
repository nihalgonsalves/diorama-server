import type { AccountDeletionStore } from "@diorama-server/core/auth/account-deletion-store";
import { and, asc, eq, inArray, isNull, lte, not, sql } from "drizzle-orm";

import { accountOf, librariesWith, notifyChanges } from "./change-feed.ts";
import { ago } from "./columns.ts";
import type { Database } from "./database.ts";
import { purgeIf } from "./diorama-store.ts";
import { existsIn, now } from "./expressions.ts";
import {
  accountDeletions,
  accounts,
  dioramaContributors,
  dioramaFilesToDelete,
  dioramas,
  invitations,
  memberships,
  orgs,
  orgsToDelete,
  storedFiles,
  users,
} from "./schema.ts";

const isDeletionOf = (userId: string) => eq(accountDeletions.userId, userId);

export const createPostgresAccountDeletionStore = (db: Database): AccountDeletionStore => ({
  request: async (userId) =>
    db.transaction(async (tx) => {
      const [requested] = await tx
        .insert(accountDeletions)
        .values({ userId })
        .onConflictDoNothing()
        .returning({ userId: accountDeletions.userId });
      if (!requested) return { outcome: "already-requested" as const };
      const isOwnAccount = eq(accounts.userId, userId);
      await tx.select({ userId: accounts.userId }).from(accounts).where(isOwnAccount).for("update");
      // A publish locks the membership, then its diorama, then its draft, which ends with its account.
      await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(eq(memberships.userId, userId))
        .orderBy(memberships.orgId)
        .for("update");
      await tx.delete(accounts).where(isOwnAccount);
      const deleted = await tx
        .update(dioramas)
        .set({ deletedAt: now })
        .where(and(eq(dioramas.ownerId, userId), isNull(dioramas.deletedAt)))
        .returning({ id: dioramas.id });
      const ids = deleted.map(({ id }) => id);
      if (ids.length > 0) await tx.delete(invitations).where(inArray(invitations.dioramaId, ids));
      await notifyChanges(tx, [
        accountOf(requested),
        ...ids.flatMap((id) => [
          { subjectId: id, topic: "comments" as const },
          { subjectId: id, topic: "versions" as const },
        ]),
        ...(await librariesWith(tx, ids)),
      ]);
      const [user] = await tx
        .select({ email: users.email, emailVerified: users.emailVerified })
        .from(users)
        .where(eq(users.id, userId));
      return {
        outcome: "requested" as const,
        verifiedEmail: user?.emailVerified ? user.email : null,
      };
    }),

  takeRequested: async (requestedFor, limit) => {
    const longestWaiting = db
      .select({ userId: accountDeletions.userId })
      .from(accountDeletions)
      .where(lte(accountDeletions.requestedAt, ago(requestedFor)))
      .orderBy(asc(sql`coalesce(${accountDeletions.lastRunAt}, ${accountDeletions.requestedAt})`))
      .limit(limit)
      .for("update", { skipLocked: true });
    const taken = await db
      .update(accountDeletions)
      .set({ lastRunAt: now })
      .where(inArray(accountDeletions.userId, longestWaiting))
      .returning({ userId: accountDeletions.userId });
    return taken.map(({ userId }) => userId);
  },

  listOwnDioramas: async (userId, limit) =>
    db
      .select({ orgId: dioramas.orgId, dioramaId: dioramas.id })
      .from(dioramas)
      .where(eq(dioramas.ownerId, userId))
      .limit(limit),

  purgeOwnDiorama: async (userId, location) => {
    await purgeIf(
      db,
      location,
      and(eq(dioramas.ownerId, userId), existsIn(accountDeletions, isDeletionOf(userId))),
    );
  },

  listDioramasWithDataBy: async (userId, limit) => {
    const rows = await db
      .select({ dioramaId: dioramaContributors.dioramaId })
      .from(dioramaContributors)
      .where(and(eq(dioramaContributors.userId, userId), eq(dioramaContributors.kind, "data")))
      .limit(limit);
    return rows.map(({ dioramaId }) => dioramaId);
  },

  forgetDataContributor: async (userId, dioramaId) => {
    await db
      .update(dioramaContributors)
      .set({ userId: null })
      .where(
        and(
          eq(dioramaContributors.dioramaId, dioramaId),
          eq(dioramaContributors.userId, userId),
          eq(dioramaContributors.kind, "data"),
        ),
      );
  },

  deleteUser: async (userId) =>
    db.transaction(async (tx) => {
      const [deletion] = await tx
        .select({ userId: accountDeletions.userId })
        .from(accountDeletions)
        .where(isDeletionOf(userId))
        .for("update");
      if (!deletion) return;
      await tx
        .insert(orgsToDelete)
        .select(
          tx
            .select({ orgId: memberships.orgId })
            .from(memberships)
            .innerJoin(orgs, eq(orgs.id, memberships.orgId))
            .where(and(eq(memberships.userId, userId), eq(orgs.kind, "personal"))),
        )
        .onConflictDoNothing();
      await tx.delete(users).where(eq(users.id, userId));
    }),

  deleteEmptiedOrgs: async () => {
    const emptied = db
      .select({ orgId: orgsToDelete.orgId })
      .from(orgsToDelete)
      .where(
        and(
          not(existsIn(dioramas, eq(dioramas.orgId, orgsToDelete.orgId))),
          not(existsIn(storedFiles, eq(storedFiles.orgId, orgsToDelete.orgId))),
          not(existsIn(dioramaFilesToDelete, eq(dioramaFilesToDelete.orgId, orgsToDelete.orgId))),
        ),
      );
    await db.delete(orgs).where(inArray(orgs.id, emptied));
  },
});
