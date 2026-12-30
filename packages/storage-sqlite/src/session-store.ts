import type { SessionStore } from "@diorama-server/core/auth/session-store";
import { and, desc, eq, isNotNull, ne } from "drizzle-orm";

import { hasAccessSince, ofAccount } from "./accounts.ts";
import { recordAccountChange, recordChange } from "./changes.ts";
import { expiresIn, isExpired, isLive } from "./columns.ts";
import { commitIf, type Database } from "./database.ts";
import { isTrue } from "./expressions.ts";
import { orgMemberOf } from "./org-members.ts";
import { accounts, browserSessions } from "./schema.ts";

export const createSqliteSessionStore = (db: Database): SessionStore => ({
  createSession: async (idHash, signIn, lifetime, browser) => {
    const created = await commitIf(
      db,
      hasAccessSince(signIn),
      db.insert(browserSessions).values({
        idHash,
        browser,
        ...signIn,
        expiresAt: expiresIn(lifetime),
      }),
      recordChange(db, { subjectId: signIn.userId, topic: "account", change: {} }),
    );
    return created.type === "committed" ? "created" : "access-ended-since-sign-in";
  },

  getSession: async (idHash) => {
    const [row] = await db
      .select({
        expiresAt: browserSessions.expiresAt,
        signedInAt: browserSessions.signedInAt,
        providerConfirmedAt: accounts.providerConfirmedAt,
        canAskProvider: isTrue(isNotNull(accounts.sealedRefreshToken)),
        member: orgMemberOf(browserSessions),
      })
      .from(browserSessions)
      .innerJoin(accounts, ofAccount(accounts, browserSessions))
      .where(and(eq(browserSessions.idHash, idHash), isLive(browserSessions.expiresAt)))
      .limit(1);
    if (!row?.member) return undefined;
    const { member, ...session } = row;
    return { ...session, ...member };
  },

  extendSession: async (idHash, lifetime) => {
    await db
      .update(browserSessions)
      .set({ expiresAt: expiresIn(lifetime) })
      .where(and(eq(browserSessions.idHash, idHash), isLive(browserSessions.expiresAt)));
  },

  deleteSession: async (idHash) => {
    const isEnding = eq(browserSessions.idHash, idHash);
    await db.batch([
      recordAccountChange(db, browserSessions, isEnding),
      db.delete(browserSessions).where(isEnding),
    ]);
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
    const isEnding = and(
      eq(browserSessions.userId, userId),
      "publicId" in which
        ? eq(browserSessions.publicId, which.publicId)
        : ne(browserSessions.idHash, which.allExceptIdHash),
    );
    await db.batch([
      recordAccountChange(db, browserSessions, isEnding),
      db.delete(browserSessions).where(isEnding),
    ]);
  },

  deleteExpired: async () => {
    await db.delete(browserSessions).where(isExpired(browserSessions.expiresAt));
  },
});
