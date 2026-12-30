import type { ProviderAccount, SignIn } from "@diorama-server/core/auth/principal";
import { and, eq, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { lockUntilTransactionEnds } from "./advisory-locks.ts";
import { accountOf, notifyChanges } from "./change-feed.ts";
import { instantOf } from "./columns.ts";
import type { Transaction } from "./database.ts";
import { clockTimestamp } from "./expressions.ts";
import {
  accounts,
  authorizationCodes,
  browserSessions,
  grants,
  pendingConsents,
} from "./schema.ts";

export const ofAccount = (
  row: { issuer: PgColumn; subject: PgColumn },
  { issuer, subject }: { issuer: PgColumn | string; subject: PgColumn | string },
) => and(eq(row.issuer, issuer), eq(row.subject, subject));

export const lockAccount = async (tx: Transaction, { issuer, subject }: ProviderAccount) => {
  await lockUntilTransactionEnds(tx, "account", JSON.stringify([issuer, subject]));
};

export const holdAccessUntilTransactionEnds = async (
  tx: Transaction,
  signIn: SignIn,
): Promise<"held" | "access-ended-since-sign-in"> => {
  const [account] = await tx
    .select({ userId: accounts.userId })
    .from(accounts)
    .where(
      and(
        ofAccount(accounts, signIn),
        eq(accounts.userId, signIn.userId),
        or(isNull(accounts.accessEndedAt), lt(accounts.accessEndedAt, signIn.signedInAt)),
      ),
    )
    .for("share");
  return account ? "held" : "access-ended-since-sign-in";
};

export const latestOf = (column: PgColumn, time: Temporal.Instant | SQL) =>
  sql`greatest(${column}, ${instantOf(time, column)})`;

export const endAccess = async (
  tx: Transaction,
  account: ProviderAccount,
  { ofSignInsUntil }: { ofSignInsUntil: Temporal.Instant | "now" },
) => {
  const ended = await tx
    .update(accounts)
    .set({
      accessEndedAt: latestOf(
        accounts.accessEndedAt,
        ofSignInsUntil === "now" ? clockTimestamp : ofSignInsUntil,
      ),
      sealedRefreshToken: null,
      providerCheckLeaseExpiresAt: null,
    })
    .where(ofAccount(accounts, account))
    .returning({ userId: accounts.userId });
  if (ended.length === 0) return;
  const endedIn = (table: { issuer: PgColumn; subject: PgColumn; signedInAt: PgColumn }) =>
    and(
      ofAccount(table, account),
      ofSignInsUntil === "now" ? undefined : lte(table.signedInAt, ofSignInsUntil),
    );
  await tx.delete(pendingConsents).where(endedIn(pendingConsents));
  await tx.delete(authorizationCodes).where(endedIn(authorizationCodes));
  await tx.delete(grants).where(endedIn(grants));
  await tx.delete(browserSessions).where(endedIn(browserSessions));
  await notifyChanges(tx, ended.map(accountOf));
};
