import { randomUUIDv7 } from "node:crypto";

import type {
  MemberStore,
  OrgToJoin,
  RecordedSignIn,
} from "@diorama-server/core/auth/member-store";
import type { OrgUser } from "@diorama-server/core/auth/principal";
import { newPersonalOrg } from "@diorama-server/core/orgs/new-personal-org";
import { and, eq, inArray, lte, notExists, sql } from "drizzle-orm";

import { isMember } from "./access.ts";
import { endAccess, latestOf, ofAccount } from "./accounts.ts";
import { sameMembership } from "./columns.ts";
import { commitIf, type Database, readNow, retryWhileStale } from "./database.ts";
import { foldCase, isAmong, now, selectRows, valueFor } from "./expressions.ts";
import { orgMemberOf } from "./org-members.ts";
import { accounts, groups, membershipGroups, memberships, orgs, users } from "./schema.ts";

export const emailColumns = (email: string | undefined, emailVerified: boolean) => ({
  email: email ?? null,
  foldedEmail: email === undefined ? null : foldCase(email),
  emailVerified,
});

const isProviderGroupOf = (orgId: string) =>
  and(eq(groups.orgId, orgId), eq(groups.source, "provider"));

export const replaceGroups = (db: Database, user: OrgUser, names: readonly string[]) =>
  [
    db
      .insert(groups)
      .select(
        selectRows(
          groups,
          names.map((name) => ({
            id: randomUUIDv7(),
            orgId: user.orgId,
            source: "provider" as const,
            name,
          })),
        ),
      )
      .onConflictDoNothing(),
    db
      .delete(membershipGroups)
      .where(
        and(
          sameMembership(membershipGroups, user),
          inArray(
            membershipGroups.groupId,
            db.select({ id: groups.id }).from(groups).where(isProviderGroupOf(user.orgId)),
          ),
        ),
      ),
    db.insert(membershipGroups).select(
      db
        .select({
          userId: valueFor(membershipGroups.userId, user.userId),
          orgId: groups.orgId,
          groupId: groups.id,
        })
        .from(groups)
        .where(and(isProviderGroupOf(user.orgId), isAmong(groups.name, names), isMember(user))),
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
  db.insert(orgs).values({ id, ...newPersonalOrg() });

export const createSqliteMemberStore = (db: Database): MemberStore => ({
  storeTimeNow: async () => readNow(db),

  /** Never matches on an email address, as people can choose theirs. */
  recordSignIn: async ({ org, identity, orgRole, signedInAt, sealedRefreshToken }) => {
    const { issuer, subject } = identity;
    const profile = {
      ...emailColumns(identity.email, identity.emailVerified),
      name: identity.name ?? null,
    };
    return retryWhileStale<RecordedSignIn>(async () => {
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
      if (recorded.type === "refused") return "stale";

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
        .innerJoin(memberships, sameMembership(memberships, { userId: accounts.userId, orgId }))
        .where(ofAccount(accounts, identity));
      if (!row?.member) return "stale";
      return { account: known ? "existing" : "new", principal: row.member.principal, signedInAt };
    });
  },

  endAccessFromEarlierSignIns: async (account) => {
    await db.batch([...endAccess(db, account, { ofSignInsUntil: "now" })]);
  },
});
