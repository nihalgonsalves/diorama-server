import { randomUUIDv7 } from "node:crypto";

import type { MemberStore, OrgToJoin } from "@diorama-server/core/auth/member-store";
import type { OrgUser } from "@diorama-server/core/auth/principal";
import { newPersonalOrg } from "@diorama-server/core/orgs/new-personal-org";
import { and, eq, lte, notExists, sql } from "drizzle-orm";

import { isMember } from "./access.ts";
import { endAccess, latestOf, ofAccount } from "./accounts.ts";
import { sameMembership } from "./columns.ts";
import { commitIf, type Database, readNow, retryWhileStale } from "./database.ts";
import { eachOf, foldCase, now } from "./expressions.ts";
import { orgMemberOf } from "./org-members.ts";
import { accounts, membershipGroups, memberships, orgs, users } from "./schema.ts";

export const emailColumns = (email: string | undefined, emailVerified: boolean) => ({
  email: email ?? null,
  foldedEmail: email === undefined ? null : foldCase(email),
  emailVerified,
});

export const replaceGroups = (db: Database, user: OrgUser, names: readonly string[]) =>
  [
    db.delete(membershipGroups).where(sameMembership(membershipGroups, user)),
    db
      .insert(membershipGroups)
      .select(
        sql`select distinct ${user.userId}, ${user.orgId}, value from ${eachOf(names)} where ${isMember(user)}`,
      ),
  ] as const;

export const orgIdOf = async (db: Database, userId: string, org: OrgToJoin) => {
  if (org.type === "existing") return org.orgId;
  const [personalOrg] = await db
    .select({ id: orgs.id })
    .from(memberships)
    .innerJoin(orgs, eq(orgs.id, memberships.orgId))
    .where(and(eq(memberships.userId, userId), eq(orgs.kind, "personal")));
  if (!personalOrg) throw new Error(`The user ${userId} has no personal org`);
  return personalOrg.id;
};

const insertPersonalOrg = (db: Database, id: string) =>
  db.insert(orgs).values({
    id,
    ...newPersonalOrg(),
  });

export const createSqliteMemberStore = (db: Database): MemberStore => ({
  storeTimeNow: async () => readNow(db),

  /** Never matches on an email address, as people can choose theirs. */
  recordSignIn: async ({ org, identity, orgRole, signedInAt, sealedRefreshToken }) => {
    const { issuer, subject } = identity;
    const profile = {
      ...emailColumns(identity.email, identity.emailVerified),
      name: identity.name ?? null,
    };
    const joined = await retryWhileStale(async () => {
      const knownAccount = db
        .select({ userId: accounts.userId })
        .from(accounts)
        .where(ofAccount(accounts, identity));
      const [known] = await knownAccount;
      const userId = known?.userId ?? randomUUIDv7();
      const createsOrg = !known && org.type === "personal";
      const orgId = createsOrg ? randomUUIDv7() : await orgIdOf(db, userId, org);
      const recorded = await commitIf(
        db,
        known ? sql`${knownAccount} = ${userId}` : notExists(knownAccount),
        db
          .insert(users)
          .values({ id: userId, ...profile })
          .onConflictDoUpdate({ target: users.id, set: { ...profile, updatedAt: now } }),
        db
          .insert(accounts)
          .values({
            issuer,
            subject,
            userId,
            lastSignedInAt: signedInAt,
            providerConfirmedAt: signedInAt,
            sealedRefreshToken,
          })
          .onConflictDoUpdate({
            target: [accounts.issuer, accounts.subject],
            set: {
              lastSignedInAt: latestOf(accounts.lastSignedInAt, signedInAt),
              providerConfirmedAt: latestOf(accounts.providerConfirmedAt, signedInAt),
              providerCheckFailedAt: null,
              ...(sealedRefreshToken !== undefined && {
                sealedRefreshToken: sql`case when ${lte(accounts.lastSignedInAt, signedInAt)} then ${sealedRefreshToken} else ${accounts.sealedRefreshToken} end`,
                providerInconclusiveAt: null,
              }),
            },
          }),
        ...(createsOrg ? [insertPersonalOrg(db, orgId)] : []),
        db
          .insert(memberships)
          .values({ userId, orgId, role: orgRole })
          .onConflictDoUpdate({
            target: [memberships.userId, memberships.orgId],
            set: { role: orgRole },
          }),
        ...replaceGroups(db, { userId, orgId }, identity.groups),
      );
      return recorded.type === "refused"
        ? "stale"
        : { account: known ? ("existing" as const) : ("new" as const), orgId };
    });

    const [row] = await db
      .select({
        member: orgMemberOf({
          userId: memberships.userId,
          orgId: memberships.orgId,
          issuer: accounts.issuer,
          subject: accounts.subject,
        }),
      })
      .from(accounts)
      .innerJoin(
        memberships,
        sameMembership(memberships, { userId: accounts.userId, orgId: joined.orgId }),
      )
      .where(ofAccount(accounts, identity));
    if (!row?.member) throw new Error("Recording a sign-in created no member");
    return { account: joined.account, principal: row.member.principal, signedInAt };
  },

  endAccessFromEarlierSignIns: async (account) => {
    await db.batch([...endAccess(db, account, { ofSignInsUntil: "now" })]);
  },
});
