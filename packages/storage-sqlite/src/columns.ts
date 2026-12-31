import { orgKinds } from "@diorama-server/core/orgs/org-store";
import { and, eq, gt, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import { existsIn, now } from "./expressions.ts";
import { dioramaVersions, grants, guestAccess, memberships, orgs, users } from "./schema.ts";

const milliseconds = (duration: Temporal.Duration) => sql`${duration.total("milliseconds")}`;

export const instantOf = (
  time: Temporal.Instant | SQLiteColumn | SQL,
  column: SQLiteColumn,
): SQL<Temporal.Instant> =>
  time instanceof Temporal.Instant ? sql`${sql.param(time, column)}` : sql`${time}`;

export const after = (
  time: SQLiteColumn | SQL,
  duration: Temporal.Duration,
): SQL<Temporal.Instant> => sql`${time} + ${milliseconds(duration)}`;

export const expiresIn = (ttl: Temporal.Duration) => after(now, ttl);

export const ago = (duration: Temporal.Duration): SQL<Temporal.Instant> =>
  sql`${now} - ${milliseconds(duration)}`;

/** Updates nothing if `added` more don't fit in the current window. */
export const countInWindow = (
  row: { windowStart: SQLiteColumn; count: SQLiteColumn },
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

export const isLive = (expiresAt: SQLiteColumn) => gt(expiresAt, now);
export const isExpired = (expiresAt: SQLiteColumn) => lte(expiresAt, now);
export const isUnleased = (leaseExpiresAt: SQLiteColumn) =>
  sql`(${isNull(leaseExpiresAt)} or ${isExpired(leaseExpiresAt)})`;

type MembershipColumns = { userId: SQLiteColumn | string; orgId: SQLiteColumn | string };

export const sameMembership = (
  row: { userId: SQLiteColumn; orgId: SQLiteColumn },
  membership: MembershipColumns,
) => and(eq(row.userId, membership.userId), eq(row.orgId, membership.orgId));

export const isGuestRow = (dioramaId: SQLiteColumn | string, userId: SQLiteColumn | string) =>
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

export const nameOfUser = (userId: SQLiteColumn, viewerOrgId: string) => {
  const name = sql`(select coalesce(${users.name}, ${emailWithin(viewerOrgId)}) from ${users} where ${users.id} = ${userId})`;
  // Drizzle leaves out the tables of columns directly in a selection, so the query goes one down.
  return sql`${name}`.mapWith((value: unknown) => z.string().nullable().parse(value));
};

export const slugOfOrg = (orgId: SQLiteColumn) => {
  const slug = sql`(select ${orgs.slug} from ${orgs} where ${orgs.id} = ${orgId})`;
  return sql`${slug}`.mapWith(String);
};

export const kindOfOrg = (orgId: SQLiteColumn) => {
  const kind = sql`(select ${orgs.kind} from ${orgs} where ${orgs.id} = ${orgId})`;
  return sql`${kind}`.mapWith((value: unknown) => z.enum(orgKinds).parse(value));
};

export const liveGrantOf = (token: MembershipColumns & { grantId: SQLiteColumn | string }) =>
  and(eq(grants.id, token.grantId), sameMembership(grants, token), isLive(grants.expiresAt));

export const expiresWithinGrant = (
  grantId: string | null,
  ttl: Temporal.Duration,
): SQL<Temporal.Instant> =>
  sql`min(${expiresIn(ttl)}, coalesce((select ${grants.expiresAt} from ${grants} where ${grants.id} = ${grantId}), ${expiresIn(ttl)}))`;

export const principalColumns = { id: memberships.userId, orgId: memberships.orgId };
