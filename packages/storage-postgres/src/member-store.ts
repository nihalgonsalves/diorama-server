import type { MemberStore } from "@diorama-server/core/auth/member-store";
import type { OrgUser, SignIn, UserIdentity } from "@diorama-server/core/auth/principal";
import { eq, lte, sql } from "drizzle-orm";

import { endAccess, latestOf, lockAccount, ofAccount } from "./accounts.ts";
import { orgMemberColumns, orgMemberFromRow, sameMembership } from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { clockTimestamp, now } from "./expressions.ts";
import { accounts, membershipGroups, memberships, orgMembers, users } from "./schema.ts";

/** Never matches on an email address, as people can choose theirs. */
const signedInUser = async (
  tx: Transaction,
  identity: UserIdentity,
  signedInAt: SignIn["signedInAt"],
  sealedRefreshToken: string | undefined,
) => {
  const { issuer, subject } = identity;
  const profile = {
    email: identity.email ?? null,
    emailVerified: identity.emailVerified,
    name: identity.name ?? null,
  };
  await lockAccount(tx, identity);
  const [account] = await tx
    .update(accounts)
    .set({
      lastSignedInAt: latestOf(accounts.lastSignedInAt, signedInAt),
      providerConfirmedAt: latestOf(accounts.providerConfirmedAt, signedInAt),
      providerCheckFailedAt: null,
      ...(sealedRefreshToken !== undefined && {
        sealedRefreshToken: sql`case when ${lte(accounts.lastSignedInAt, signedInAt)} then ${sealedRefreshToken} else ${accounts.sealedRefreshToken} end`,
        providerInconclusiveAt: null,
      }),
    })
    .where(ofAccount(accounts, identity))
    .returning({ userId: accounts.userId });
  if (account) {
    await tx
      .update(users)
      .set({ ...profile, updatedAt: now })
      .where(eq(users.id, account.userId));
    return account.userId;
  }
  const [user] = await tx.insert(users).values(profile).returning({ id: users.id });
  if (!user) throw new Error("Creating a user returned no row");
  await tx.insert(accounts).values({
    issuer,
    subject,
    userId: user.id,
    lastSignedInAt: signedInAt,
    providerConfirmedAt: signedInAt,
    sealedRefreshToken,
  });
  return user.id;
};

export const replaceGroups = async (
  tx: Transaction,
  { userId, orgId }: OrgUser,
  names: readonly string[],
) => {
  await tx.delete(membershipGroups).where(sameMembership(membershipGroups, { userId, orgId }));
  const groups = new Set(names);
  if (groups.size > 0) {
    await tx
      .insert(membershipGroups)
      .values(Array.from(groups, (name) => ({ userId, orgId, name })));
  }
};

export const createPostgresMemberStore = (db: Database): MemberStore => ({
  storeTimeNow: async () => {
    const [clock] = await db.select({ now: clockTimestamp }).from(sql`(select) as one_row`);
    if (!clock) throw new Error("Reading the time returned no row");
    return clock.now;
  },

  recordSignIn: async ({ orgId, identity, orgRole, signedInAt, sealedRefreshToken }) =>
    db.transaction(async (tx) => {
      const userId = await signedInUser(tx, identity, signedInAt, sealedRefreshToken);
      await tx
        .insert(memberships)
        .values({ userId, orgId, role: orgRole })
        .onConflictDoUpdate({
          target: [memberships.userId, memberships.orgId],
          set: { role: orgRole },
        });
      await replaceGroups(tx, { userId, orgId }, identity.groups);

      const [member] = await tx
        .select({ principal: orgMemberColumns(accounts) })
        .from(accounts)
        .innerJoin(orgMembers, sameMembership(orgMembers, { userId: accounts.userId, orgId }))
        .where(ofAccount(accounts, identity));
      if (!member) throw new Error("Recording a sign-in created no member");
      return { principal: orgMemberFromRow(member.principal), signedInAt };
    }),

  endAccessFromEarlierSignIns: async (account) =>
    db.transaction(async (tx) => {
      await lockAccount(tx, account);
      await endAccess(tx, account, { ofSignInsUntil: "now" });
    }),
});
