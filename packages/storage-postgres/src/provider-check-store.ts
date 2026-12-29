import type { AdmittedMember } from "@diorama-server/core/auth/member-store";
import type { ProviderAccount } from "@diorama-server/core/auth/principal";
import type {
  ProviderCheckStore,
  ProviderCheckTiming,
} from "@diorama-server/core/auth/provider-check-store";
import { and, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";

import { endAccess, ofAccount } from "./accounts.ts";
import { ago, expiresIn, isUnleased, sameMembership } from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { falseIfNull, now } from "./expressions.ts";
import { orgIdOf, replaceGroups } from "./member-store.ts";
import { accounts, memberships, users } from "./schema.ts";

const isCheckDue = ({ confirmedWithin, retryFailedAfter }: ProviderCheckTiming) =>
  and(
    isNotNull(accounts.sealedRefreshToken),
    lte(accounts.providerConfirmedAt, ago(confirmedWithin)),
    or(
      isNull(accounts.providerInconclusiveAt),
      lte(accounts.providerInconclusiveAt, ago(confirmedWithin)),
    ),
    or(
      isNull(accounts.providerCheckFailedAt),
      lte(accounts.providerCheckFailedAt, ago(retryFailedAfter)),
    ),
  );

const updateMember = async (
  tx: Transaction,
  userId: string,
  { org, identity, orgRole }: AdmittedMember,
) => {
  const { email, emailVerified, name, groups } = identity;
  await tx
    .update(users)
    .set({
      ...(email !== undefined && { email, emailVerified }),
      name,
      updatedAt: now,
    })
    .where(eq(users.id, userId));
  const [membership] = await tx
    .update(memberships)
    .set({ role: orgRole })
    .where(sameMembership(memberships, { userId, orgId: await orgIdOf(tx, userId, org) }))
    .returning({ userId: memberships.userId, orgId: memberships.orgId });
  if (membership) await replaceGroups(tx, membership, groups);
};

export const createPostgresProviderCheckStore = (db: Database): ProviderCheckStore => ({
  claimCheck: async (account, timing, lease) => {
    const [claimed] = await db
      .update(accounts)
      .set({ providerCheckLeaseExpiresAt: expiresIn(lease) })
      .where(
        and(
          ofAccount(accounts, account),
          isCheckDue(timing),
          isUnleased(accounts.providerCheckLeaseExpiresAt),
        ),
      )
      .returning({
        sealedRefreshToken: accounts.sealedRefreshToken,
        lastSignedInAt: accounts.lastSignedInAt,
      });
    if (!claimed || claimed.sealedRefreshToken === null) return { type: "running-or-not-due" };
    return {
      type: "claimed",
      check: {
        issuer: account.issuer,
        subject: account.subject,
        sealedRefreshToken: claimed.sealedRefreshToken,
        lastSignedInAt: claimed.lastSignedInAt,
      },
    };
  },

  finishCheckUnlessSuperseded: async (check, result) => {
    const finishWith = async (
      tx: Database | Transaction,
      sealedRefreshToken: string,
      changes: PgUpdateSetSource<typeof accounts>,
    ) => {
      const [account] = await tx
        .update(accounts)
        .set(changes)
        .where(and(ofAccount(accounts, check), eq(accounts.sealedRefreshToken, sealedRefreshToken)))
        .returning({ userId: accounts.userId });
      return account
        ? { type: "finished" as const, userId: account.userId }
        : { type: "superseded" as const };
    };

    if (result.type === "confirmed") {
      // The provider has rotated the refresh token, so it's kept even if the member update fails.
      const rotated = await finishWith(db, check.sealedRefreshToken, {
        sealedRefreshToken: result.sealedRefreshToken,
      });
      if (rotated.type === "superseded") return;
      await db.transaction(async (tx) => {
        const finished = await finishWith(tx, result.sealedRefreshToken, {
          providerCheckLeaseExpiresAt: null,
          providerConfirmedAt: now,
          providerInconclusiveAt: null,
          providerCheckFailedAt: null,
        });
        if (finished.type === "finished") {
          await updateMember(tx, finished.userId, result.member);
        }
      });
      return;
    }

    await db.transaction(async (tx) => {
      const finish = async (changes: PgUpdateSetSource<typeof accounts>) =>
        finishWith(tx, check.sealedRefreshToken, { providerCheckLeaseExpiresAt: null, ...changes });
      switch (result.type) {
        case "failed":
          await finish({ providerCheckFailedAt: now });
          return;
        case "inconclusive":
          await finish({
            sealedRefreshToken: result.sealedRefreshToken,
            providerInconclusiveAt: now,
            providerCheckFailedAt: null,
          });
          return;
        case "not-admitted":
          if ((await finish({})).type === "finished") {
            await endAccess(tx, check, { ofSignInsUntil: "now" });
          }
          return;
        case "refresh-token-refused":
          // A sign-in still on its way has its own answer from the provider.
          if ((await finish({})).type === "finished") {
            await endAccess(tx, check, { ofSignInsUntil: check.lastSignedInAt });
          }
          return;
        default:
          result satisfies never;
      }
    });
  },

  getFacts: async (account: ProviderAccount, { confirmedWithin, outageLimit }) => {
    const [facts] = await db
      .select({
        accessEnded: falseIfNull(lte(accounts.lastSignedInAt, accounts.accessEndedAt)),
        confirmedRecently: falseIfNull(gt(accounts.providerConfirmedAt, ago(confirmedWithin))),
        canConfirm: falseIfNull(
          and(isNotNull(accounts.sealedRefreshToken), isNull(accounts.providerInconclusiveAt)),
        ),
        withinOutageLimit: falseIfNull(gt(accounts.providerConfirmedAt, ago(outageLimit))),
      })
      .from(accounts)
      .where(ofAccount(accounts, account));
    return (
      facts ?? {
        accessEnded: true,
        confirmedRecently: false,
        canConfirm: false,
        withinOutageLimit: false,
      }
    );
  },
});
