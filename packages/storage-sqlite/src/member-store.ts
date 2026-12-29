import { randomUUIDv7 } from "node:crypto";

import type { MemberStore } from "@diorama-server/core/auth/member-store";
import type { OrgUser } from "@diorama-server/core/auth/principal";
import { lte, notExists, sql } from "drizzle-orm";

import { isMember } from "./access.ts";
import { endAccess, latestOf, ofAccount } from "./accounts.ts";
import { sameMembership } from "./columns.ts";
import { commitIf, type Database, readNow, retryWhileStale } from "./database.ts";
import { eachOf, foldCase, now } from "./expressions.ts";
import { orgMemberOf } from "./org-members.ts";
import { accounts, membershipGroups, memberships, users } from "./schema.ts";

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

export const createSqliteMemberStore = (db: Database): MemberStore => ({
  storeTimeNow: async () => readNow(db),

  /** Never matches on an email address, as people can choose theirs. */
  recordSignIn: async ({ orgId, identity, orgRole, signedInAt, sealedRefreshToken }) => {
    const { issuer, subject } = identity;
    const profile = {
      ...emailColumns(identity.email, identity.emailVerified),
      name: identity.name ?? null,
    };
    await retryWhileStale(async () => {
      const account = db
        .select({ userId: accounts.userId })
        .from(accounts)
        .where(ofAccount(accounts, identity));
      const [known] = await account;
      const userId = known?.userId ?? randomUUIDv7();
      const recorded = await commitIf(
        db,
        known ? sql`${account} = ${userId}` : notExists(account),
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
        db
          .insert(memberships)
          .values({ userId, orgId, role: orgRole })
          .onConflictDoUpdate({
            target: [memberships.userId, memberships.orgId],
            set: { role: orgRole },
          }),
        ...replaceGroups(db, { userId, orgId }, identity.groups),
      );
      return recorded.type === "refused" ? "stale" : { userId };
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
      .innerJoin(memberships, sameMembership(memberships, { userId: accounts.userId, orgId }))
      .where(ofAccount(accounts, identity));
    if (!row?.member) throw new Error("Recording a sign-in created no member");
    return { principal: row.member.principal, signedInAt };
  },

  endAccessFromEarlierSignIns: async (account) => {
    await db.batch([...endAccess(db, account, { ofSignInsUntil: "now" })]);
  },
});
