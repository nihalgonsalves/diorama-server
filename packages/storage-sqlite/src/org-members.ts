import { type OrgMember, type OrgRole, orgRoles } from "@diorama-server/core/auth/principal";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { and, eq, sql } from "drizzle-orm";
import { alias, QueryBuilder, type SQLiteColumn } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import { sameMembership } from "./columns.ts";
import { groups, membershipGroups, memberships, orgs, users } from "./schema.ts";

// Aliased, as the query around it can select from `memberships` too.
const members = alias(memberships, "members");

const orgMembersJson = jsonCodec(
  z.array(
    z.object({
      orgRole: z.enum(orgRoles),
      principal: z.object({
        id: z.string(),
        orgId: z.string(),
        orgSlug: z.string(),
        issuer: z.string(),
        subject: z.string(),
        email: z.string().nullable(),
        name: z.string().nullable(),
        groups: z.array(z.string()),
      }),
    }),
  ),
);

const memberFrom = (value: unknown): { orgRole: OrgRole; principal: OrgMember } | undefined => {
  const [member] = orgMembersJson.parse(value);
  if (!member) return undefined;
  const { email, name, ...principal } = member.principal;
  return {
    orgRole: member.orgRole,
    principal: {
      ...principal,
      ...(email === null ? {} : { email }),
      ...(name === null ? {} : { name }),
    },
  };
};

/** Undefined once the membership ends. */
export const orgMemberOf = (signIn: {
  userId: SQLiteColumn;
  orgId: SQLiteColumn;
  issuer: SQLiteColumn;
  subject: SQLiteColumn;
}) => {
  const query = new QueryBuilder();
  const groupNames = query
    .select({
      all: sql`json_group_array(${groups.name} order by ${groups.name})`,
    })
    .from(membershipGroups)
    .innerJoin(groups, eq(groups.id, membershipGroups.groupId))
    .where(
      and(eq(membershipGroups.userId, members.userId), eq(membershipGroups.orgId, members.orgId)),
    );
  const principal = sql`json_object('id', ${members.userId}, 'orgId', ${members.orgId}, 'orgSlug', ${orgs.slug}, 'issuer', ${signIn.issuer}, 'subject', ${signIn.subject}, 'email', ${users.email}, 'name', ${users.name}, 'groups', json((${groupNames})))`;
  const found = query
    .select({
      all: sql`json_group_array(json_object('orgRole', ${members.role}, 'principal', ${principal}))`,
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(orgs, eq(orgs.id, members.orgId))
    .where(sameMembership(members, signIn));
  return sql`${found}`.mapWith(memberFrom);
};
