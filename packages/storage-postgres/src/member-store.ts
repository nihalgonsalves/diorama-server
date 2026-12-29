import type {
  MemberStore,
  OrgToJoin,
  RecordedSignIn,
  SignInToRecord,
} from "@diorama-server/core/auth/member-store";
import type { OrgUser, UserIdentity } from "@diorama-server/core/auth/principal";
import { newPersonalOrg } from "@diorama-server/core/orgs/new-personal-org";
import { and, eq, lte, sql } from "drizzle-orm";

import { endAccess, latestOf, lockAccount, ofAccount } from "./accounts.ts";
import { orgMemberColumns, orgMemberFromRow, sameMembership } from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { clockTimestamp, now } from "./expressions.ts";
import { accounts, membershipGroups, memberships, orgMembers, orgs, users } from "./schema.ts";

const profileOf = ({ email, emailVerified, name }: UserIdentity) => ({
  email: email ?? null,
  emailVerified,
  name: name ?? null,
});

/** Never matches on an email address, as people can choose theirs. */
const signInToExistingAccount = async (
  tx: Transaction,
  { identity, signedInAt, sealedRefreshToken }: SignInToRecord,
): Promise<{ type: "found"; userId: string } | { type: "unknown-account" }> => {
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
  if (!account) return { type: "unknown-account" };
  await tx
    .update(users)
    .set({ ...profileOf(identity), updatedAt: now })
    .where(eq(users.id, account.userId));
  return { type: "found", userId: account.userId };
};

const createUserWithAccount = async (
  tx: Transaction,
  { identity, signedInAt, sealedRefreshToken }: SignInToRecord,
) => {
  const [user] = await tx.insert(users).values(profileOf(identity)).returning({ id: users.id });
  if (!user) throw new Error("Creating a user returned no row");
  await tx.insert(accounts).values({
    issuer: identity.issuer,
    subject: identity.subject,
    userId: user.id,
    lastSignedInAt: signedInAt,
    providerConfirmedAt: signedInAt,
    sealedRefreshToken,
  });
  return user.id;
};

const createPersonalOrg = async (tx: Transaction) => {
  const [org] = await tx
    .insert(orgs)
    .values({
      ...newPersonalOrg(),
    })
    .returning({ id: orgs.id });
  if (!org) throw new Error("Creating a personal org returned no row");
  return org.id;
};

export const orgIdOf = async (tx: Transaction, userId: string, org: OrgToJoin) => {
  if (org.type === "existing") return org.orgId;
  const [personalOrg] = await tx
    .select({ id: orgs.id })
    .from(memberships)
    .innerJoin(orgs, eq(orgs.id, memberships.orgId))
    .where(and(eq(memberships.userId, userId), eq(orgs.kind, "personal")));
  if (!personalOrg) throw new Error(`The user ${userId} has no personal org`);
  return personalOrg.id;
};

const joinOrg = async (
  tx: Transaction,
  signIn: SignInToRecord,
): Promise<OrgUser & Pick<RecordedSignIn, "account">> => {
  const { org } = signIn;
  await lockAccount(tx, signIn.identity);
  const account = await signInToExistingAccount(tx, signIn);
  if (account.type === "found") {
    const { userId } = account;
    return { account: "existing", userId, orgId: await orgIdOf(tx, userId, org) };
  }
  return {
    account: "new",
    userId: await createUserWithAccount(tx, signIn),
    orgId: org.type === "existing" ? org.orgId : await createPersonalOrg(tx),
  };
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

  recordSignIn: async (signIn) =>
    db.transaction(async (tx) => {
      const { identity, orgRole, signedInAt } = signIn;
      const { account, userId, orgId } = await joinOrg(tx, signIn);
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
      return { account, principal: orgMemberFromRow(member.principal), signedInAt };
    }),

  endAccessFromEarlierSignIns: async (account) =>
    db.transaction(async (tx) => {
      await lockAccount(tx, account);
      await endAccess(tx, account, { ofSignInsUntil: "now" });
    }),
});
