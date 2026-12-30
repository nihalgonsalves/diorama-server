import type { ProviderAccount, SignIn } from "@diorama-server/core/auth/principal";
import { and, eq, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import { recordAccountChange } from "./changes.ts";
import { instantOf } from "./columns.ts";
import type { Database } from "./database.ts";
import { existsIn, now } from "./expressions.ts";
import {
  accounts,
  authorizationCodes,
  browserSessions,
  grants,
  pendingConsents,
} from "./schema.ts";

export const ofAccount = (
  row: { issuer: SQLiteColumn; subject: SQLiteColumn },
  { issuer, subject }: { issuer: SQLiteColumn | string; subject: SQLiteColumn | string },
) => and(eq(row.issuer, issuer), eq(row.subject, subject));

export const hasAccessSince = (signIn: SignIn) =>
  existsIn(
    accounts,
    and(
      ofAccount(accounts, signIn),
      eq(accounts.userId, signIn.userId),
      or(isNull(accounts.accessEndedAt), lt(accounts.accessEndedAt, signIn.signedInAt)),
    ),
  );

export const latestOf = (column: SQLiteColumn, time: Temporal.Instant | SQL) =>
  sql`max(coalesce(${column}, 0), ${instantOf(time, column)})`;

export const endAccess = (
  db: Database,
  account: ProviderAccount,
  { ofSignInsUntil }: { ofSignInsUntil: Temporal.Instant | "now" },
) => {
  const endedIn = (table: {
    issuer: SQLiteColumn;
    subject: SQLiteColumn;
    signedInAt: SQLiteColumn;
  }) =>
    and(
      ofAccount(table, account),
      ofSignInsUntil === "now" ? undefined : lte(table.signedInAt, ofSignInsUntil),
    );
  return [
    recordAccountChange(db, accounts, ofAccount(accounts, account)),
    db
      .update(accounts)
      .set({
        accessEndedAt: latestOf(
          accounts.accessEndedAt,
          ofSignInsUntil === "now" ? now : ofSignInsUntil,
        ),
        sealedRefreshToken: null,
        providerCheckLeaseExpiresAt: null,
      })
      .where(ofAccount(accounts, account)),
    db.delete(pendingConsents).where(endedIn(pendingConsents)),
    db.delete(authorizationCodes).where(endedIn(authorizationCodes)),
    db.delete(grants).where(endedIn(grants)),
    db.delete(browserSessions).where(endedIn(browserSessions)),
  ] as const;
};
