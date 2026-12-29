import type { AdmittedMember } from "@diorama-server/core/auth/member-store";
import type { ProviderAccount } from "@diorama-server/core/auth/principal";
import type {
  ProviderCheckStore,
  ProviderCheckTiming,
} from "@diorama-server/core/auth/provider-check-store";
import { and, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteUpdateSetSource } from "drizzle-orm/sqlite-core";

import { endAccess, ofAccount } from "./accounts.ts";
import { ago, expiresIn, isUnleased, sameMembership } from "./columns.ts";
import { commitIf, type Database } from "./database.ts";
import { existsIn, isTrue, now } from "./expressions.ts";
import { emailColumns, orgIdOf, replaceGroups } from "./member-store.ts";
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

const updateMember = (
  db: Database,
  userId: string,
  orgId: string,
  { identity, orgRole }: AdmittedMember,
) => {
  const { email, emailVerified, name, groups } = identity;
  return [
    db
      .update(users)
      .set({
        ...(email !== undefined && emailColumns(email, emailVerified)),
        name,
        updatedAt: now,
      })
      .where(eq(users.id, userId)),
    db
      .update(memberships)
      .set({ role: orgRole })
      .where(sameMembership(memberships, { userId, orgId })),
    ...replaceGroups(db, { userId, orgId }, groups),
  ] as const;
};

export const createSqliteProviderCheckStore = (db: Database): ProviderCheckStore => ({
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
    const isHolding = (sealedRefreshToken: string) =>
      and(ofAccount(accounts, check), eq(accounts.sealedRefreshToken, sealedRefreshToken));
    const finishIfHolding = async (
      sealedRefreshToken: string,
      changes: SQLiteUpdateSetSource<typeof accounts>,
      ...others: BatchItem<"sqlite">[]
    ) =>
      commitIf(
        db,
        existsIn(accounts, isHolding(sealedRefreshToken)),
        db
          .update(accounts)
          .set({ providerCheckLeaseExpiresAt: null, ...changes })
          .where(ofAccount(accounts, check)),
        ...others,
      );

    switch (result.type) {
      case "confirmed": {
        // The provider has rotated the refresh token, so it's kept even if the member update fails.
        const [rotated] = await db
          .update(accounts)
          .set({ sealedRefreshToken: result.sealedRefreshToken })
          .where(isHolding(check.sealedRefreshToken))
          .returning({ userId: accounts.userId });
        if (!rotated) return;
        const orgId = await orgIdOf(db, rotated.userId, result.member.org);
        await finishIfHolding(
          result.sealedRefreshToken,
          { providerConfirmedAt: now, providerInconclusiveAt: null, providerCheckFailedAt: null },
          ...updateMember(db, rotated.userId, orgId, result.member),
        );
        return;
      }
      case "failed":
        await finishIfHolding(check.sealedRefreshToken, { providerCheckFailedAt: now });
        return;
      case "inconclusive":
        await finishIfHolding(check.sealedRefreshToken, {
          sealedRefreshToken: result.sealedRefreshToken,
          providerInconclusiveAt: now,
          providerCheckFailedAt: null,
        });
        return;
      case "not-admitted":
        await finishIfHolding(
          check.sealedRefreshToken,
          {},
          ...endAccess(db, check, { ofSignInsUntil: "now" }),
        );
        return;
      case "refresh-token-refused":
        // A sign-in still on its way has its own answer from the provider.
        await finishIfHolding(
          check.sealedRefreshToken,
          {},
          ...endAccess(db, check, { ofSignInsUntil: check.lastSignedInAt }),
        );
        return;
      default:
        result satisfies never;
    }
  },

  getFacts: async (account: ProviderAccount, { confirmedWithin, outageLimit }) => {
    const [facts] = await db
      .select({
        accessEnded: isTrue(lte(accounts.lastSignedInAt, accounts.accessEndedAt)),
        confirmedRecently: isTrue(gt(accounts.providerConfirmedAt, ago(confirmedWithin))),
        canConfirm: isTrue(
          and(isNotNull(accounts.sealedRefreshToken), isNull(accounts.providerInconclusiveAt)),
        ),
        withinOutageLimit: isTrue(gt(accounts.providerConfirmedAt, ago(outageLimit))),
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
