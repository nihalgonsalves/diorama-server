import type { AccountDeletionStore } from "@diorama-server/core/auth/account-deletion-store";
import { and, asc, eq, inArray, isNull, lte, not, sql } from "drizzle-orm";

import { recordAccountChange, recordChangeOfEachDiorama, recordLibraryChange } from "./changes.ts";
import { ago } from "./columns.ts";
import { commitIf, type Database } from "./database.ts";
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

export const createSqliteAccountDeletionStore = (db: Database): AccountDeletionStore => ({
  request: async (userId) => {
    const live = and(eq(dioramas.ownerId, userId), isNull(dioramas.deletedAt));
    const liveIds = db.select({ id: dioramas.id }).from(dioramas).where(live);
    const [user] = await db
      .select({ email: users.email, emailVerified: users.emailVerified })
      .from(users)
      .where(eq(users.id, userId));
    const requested = await commitIf(
      db,
      not(existsIn(accountDeletions, isDeletionOf(userId))),
      db.insert(accountDeletions).values({ userId }),
      recordAccountChange(db, accounts, eq(accounts.userId, userId)),
      db.delete(accounts).where(eq(accounts.userId, userId)),
      db.delete(invitations).where(inArray(invitations.dioramaId, liveIds)),
      recordChangeOfEachDiorama(db, "comments", live),
      recordChangeOfEachDiorama(db, "versions", live),
      ...recordLibraryChange(db, live),
      db.update(dioramas).set({ deletedAt: now }).where(live),
    );
    if (requested.type === "refused") return { outcome: "already-requested" };
    return { outcome: "requested", verifiedEmail: user?.emailVerified ? user.email : null };
  },

  takeRequested: async (requestedFor, limit) => {
    const longestWaiting = db
      .select({ userId: accountDeletions.userId })
      .from(accountDeletions)
      .where(lte(accountDeletions.requestedAt, ago(requestedFor)))
      .orderBy(asc(sql`coalesce(${accountDeletions.lastRunAt}, ${accountDeletions.requestedAt})`))
      .limit(limit);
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

  deleteUser: async (userId) => {
    await commitIf(
      db,
      existsIn(accountDeletions, isDeletionOf(userId)),
      db
        .insert(orgsToDelete)
        .select(
          db
            .select({ orgId: memberships.orgId })
            .from(memberships)
            .innerJoin(orgs, eq(orgs.id, memberships.orgId))
            .where(and(eq(memberships.userId, userId), eq(orgs.kind, "personal"))),
        )
        .onConflictDoNothing(),
      db.delete(users).where(eq(users.id, userId)),
    );
  },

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
