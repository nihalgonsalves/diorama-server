import type { OrgMember } from "@diorama-server/core/auth/principal";
import { and, eq, gt, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

import { existsIn, now } from "./expressions.ts";
import {
  dioramaVersions,
  grants,
  guestAccess,
  memberships,
  orgMembers,
  orgs,
  users,
} from "./schema.ts";

export const interval = (duration: Temporal.Duration) =>
  sql`make_interval(secs => ${duration.total("seconds")})`;

export const instantOf = (
  time: Temporal.Instant | PgColumn | SQL,
  column: PgColumn,
): SQL<Temporal.Instant> =>
  time instanceof Temporal.Instant ? sql`${sql.param(time, column)}::timestamptz` : sql`${time}`;

export const expiresIn = (ttl: Temporal.Duration): SQL<Temporal.Instant> =>
  sql`${now} + ${interval(ttl)}`;

export const ago = (duration: Temporal.Duration): SQL<Temporal.Instant> =>
  sql`${now} - ${interval(duration)}`;

/** Updates nothing if `added` more don't fit in the current window. */
export const countInWindow = (
  row: { windowStart: PgColumn; count: PgColumn },
  { count, per }: { count: number; per: Temporal.Duration },
  added = 1,
) => {
  const windowEnded = lte(row.windowStart, ago(per));
  return {
    set: {
      count: sql`case when ${windowEnded} then ${added} else ${row.count} + ${added} end`,
      windowStart: sql`case when ${windowEnded} then ${now} else ${row.windowStart} end`,
    },
    setWhere: sql`${windowEnded} or ${row.count} + ${added} <= ${count}`,
  };
};

export const versionOf = (dioramaId: string, versionId: string) =>
  and(eq(dioramaVersions.id, versionId), eq(dioramaVersions.dioramaId, dioramaId));

export const isLive = (expiresAt: PgColumn) => gt(expiresAt, now);
export const isExpired = (expiresAt: PgColumn) => lte(expiresAt, now);
export const isUnleased = (leaseExpiresAt: PgColumn) =>
  sql`(${isNull(leaseExpiresAt)} or ${isExpired(leaseExpiresAt)})`;

type MembershipColumns = { userId: PgColumn | string; orgId: PgColumn | string };

export const sameMembership = (
  row: { userId: PgColumn; orgId: PgColumn },
  membership: MembershipColumns,
) => and(eq(row.userId, membership.userId), eq(row.orgId, membership.orgId));

export const isGuestRow = (dioramaId: PgColumn | string, userId: PgColumn | string) =>
  and(eq(guestAccess.dioramaId, dioramaId), eq(guestAccess.userId, userId));

const isInOrg = (orgId: string) =>
  existsIn(memberships, sameMembership(memberships, { userId: users.id, orgId }));

const emailIf = (isVisible: SQL | undefined) =>
  sql`case when ${isVisible} then ${users.email} end`.mapWith((value: unknown) =>
    z.string().nullable().parse(value),
  );

export const emailWithin = (viewerOrgId: string) => emailIf(isInOrg(viewerOrgId));

export const emailForOwnerOf = (diorama: { id: string; orgId: string }) =>
  emailIf(or(isInOrg(diorama.orgId), existsIn(guestAccess, isGuestRow(diorama.id, users.id))));

export const nameOfUser = (userId: PgColumn, viewerOrgId: string) =>
  sql<
    string | null
  >`(select coalesce(${users.name}, ${emailWithin(viewerOrgId)}) from ${users} where ${users.id} = ${userId})`;

export const slugOfOrg = (orgId: PgColumn) =>
  sql`(select ${orgs.slug} from ${orgs} where ${orgs.id} = ${orgId})`.mapWith(orgs.slug);

export const kindOfOrg = (orgId: PgColumn) =>
  sql`(select ${orgs.kind} from ${orgs} where ${orgs.id} = ${orgId})`.mapWith(orgs.kind);

export const liveGrantOf = (token: MembershipColumns & { grantId: PgColumn | string }) =>
  and(eq(grants.id, token.grantId), sameMembership(grants, token), isLive(grants.expiresAt));

/** With a null `grantId`, only `ttl` limits it: `least` ignores nulls. */
export const expiresWithinGrant = (
  grantId: string | null,
  ttl: Temporal.Duration,
): SQL<Temporal.Instant> =>
  sql`least(${expiresIn(ttl)}, (select ${grants.expiresAt} from ${grants} where ${grants.id} = ${grantId}))`;

export const principalColumns = { id: memberships.userId, orgId: memberships.orgId };

export const orgMemberColumns = <Issuer extends PgColumn, Subject extends PgColumn>(account: {
  issuer: Issuer;
  subject: Subject;
}) => ({
  id: orgMembers.userId,
  orgId: orgMembers.orgId,
  orgSlug: orgMembers.orgSlug,
  issuer: account.issuer,
  subject: account.subject,
  email: orgMembers.email,
  name: orgMembers.name,
  groups: orgMembers.groups,
});

export const orgMemberFromRow = ({
  email,
  name,
  ...member
}: Omit<OrgMember, "email" | "name"> & {
  email: string | null;
  name: string | null;
}): OrgMember => ({
  ...member,
  ...(email === null ? {} : { email }),
  ...(name === null ? {} : { name }),
});
