import type { SessionStore } from "@diorama-server/core/auth/session-store";
import { and, desc, eq, isNotNull, ne, sql, type SQL } from "drizzle-orm";

import { holdAccessUntilTransactionEnds, ofAccount } from "./accounts.ts";
import { accountOf, notifyChanges } from "./change-feed.ts";
import {
  expiresIn,
  isExpired,
  isLive,
  orgMemberColumns,
  orgMemberFromRow,
  sameMembership,
} from "./columns.ts";
import type { Database } from "./database.ts";
import { accounts, browserSessions, orgMembers } from "./schema.ts";

const endSessionsWhere = async (db: Database, isEnding: SQL | undefined) =>
  db.transaction(async (tx) => {
    const ended = await tx
      .delete(browserSessions)
      .where(isEnding)
      .returning({ userId: browserSessions.userId });
    await notifyChanges(tx, ended.map(accountOf));
  });

export const createPostgresSessionStore = (db: Database): SessionStore => ({
  createSession: async (idHash, signIn, lifetime, browser) =>
    db.transaction(async (tx) => {
      const access = await holdAccessUntilTransactionEnds(tx, signIn);
      if (access !== "held") return access;
      await tx.insert(browserSessions).values({
        idHash,
        browser,
        ...signIn,
        expiresAt: expiresIn(lifetime),
      });
      await notifyChanges(tx, [accountOf(signIn)]);
      return "created";
    }),

  getSession: async (idHash) => {
    const [row] = await db
      .select({
        expiresAt: browserSessions.expiresAt,
        orgRole: orgMembers.role,
        signedInAt: browserSessions.signedInAt,
        providerConfirmedAt: accounts.providerConfirmedAt,
        canAskProvider: sql<boolean>`${isNotNull(accounts.sealedRefreshToken)}`,
        principal: orgMemberColumns(browserSessions),
      })
      .from(browserSessions)
      .innerJoin(orgMembers, sameMembership(orgMembers, browserSessions))
      .innerJoin(accounts, ofAccount(accounts, browserSessions))
      .where(and(eq(browserSessions.idHash, idHash), isLive(browserSessions.expiresAt)))
      .limit(1);
    return row && { ...row, principal: orgMemberFromRow(row.principal) };
  },

  extendSession: async (idHash, lifetime) => {
    await db
      .update(browserSessions)
      .set({ expiresAt: expiresIn(lifetime) })
      .where(and(eq(browserSessions.idHash, idHash), isLive(browserSessions.expiresAt)));
  },

  deleteSession: async (idHash) => {
    await endSessionsWhere(db, eq(browserSessions.idHash, idHash));
  },

  listSessions: async (userId, currentIdHash) => {
    const rows = await db
      .select({
        idHash: browserSessions.idHash,
        publicId: browserSessions.publicId,
        browser: browserSessions.browser,
        signedInAt: browserSessions.signedInAt,
      })
      .from(browserSessions)
      .where(and(eq(browserSessions.userId, userId), isLive(browserSessions.expiresAt)))
      .orderBy(
        desc(eq(browserSessions.idHash, currentIdHash)),
        desc(browserSessions.signedInAt),
        browserSessions.publicId,
      );
    return rows.map(({ idHash, publicId, browser, signedInAt }) => ({
      publicId,
      browser: browser ?? undefined,
      isCurrent: idHash === currentIdHash,
      signedInAt,
    }));
  },

  endSessions: async (userId, which) => {
    await endSessionsWhere(
      db,
      and(
        eq(browserSessions.userId, userId),
        "publicId" in which
          ? eq(browserSessions.publicId, which.publicId)
          : ne(browserSessions.idHash, which.allExceptIdHash),
      ),
    );
  },

  deleteExpired: async () => {
    await db.delete(browserSessions).where(isExpired(browserSessions.expiresAt));
  },
});
