import {
  type AuthorizedDiorama,
  authorize,
  type DioramaAccess,
  type DioramaMember,
} from "@diorama-server/core/auth/authorization";
import type { DioramaAction } from "@diorama-server/core/auth/diorama-actions";
import type { OrgUser, Principal } from "@diorama-server/core/auth/principal";
import { sharedRoleSchema } from "@diorama-server/core/auth/roles";
import { dataRulesSchema } from "@diorama-server/core/data/data-rules";
import type { Visibility } from "@diorama-server/core/dioramas/diorama-store";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { and, eq, or, type SQL, sql } from "drizzle-orm";
import { QueryBuilder, type SQLiteColumn } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import { sameMembership } from "./columns.ts";
import type { Database } from "./database.ts";
import { existsIn, isTrue } from "./expressions.ts";
import { dioramaAccess, dioramas, dioramaVersions, liveDioramas, memberships } from "./schema.ts";

const membersSchema = z.array(
  z.object({ userId: z.string(), sharedRoles: z.array(sharedRoleSchema) }),
);
const visibilitySchema = z.enum(["everyone", "people", "private"]);

const membersJson = jsonCodec(membersSchema);

export const isEveryoneEntry = eq(dioramaAccess.subject, "everyone");
export const isEntryOf = (userId: SQLiteColumn | string) =>
  and(eq(dioramaAccess.subject, "person"), eq(dioramaAccess.userId, userId));

const isShared = (dioramaId: SQLiteColumn, entry: SQL | undefined) =>
  existsIn(dioramaAccess, and(eq(dioramaAccess.dioramaId, dioramaId), entry));

export const visibilityOf = (dioramaId: SQLiteColumn) =>
  sql`case when ${isShared(dioramaId, isEveryoneEntry)} then 'everyone' when ${isShared(dioramaId, eq(dioramaAccess.subject, "person"))} then 'people' else 'private' end`.mapWith(
    (value: unknown): Visibility => visibilitySchema.parse(value),
  );

export const hasOwnEntry = (dioramaId: SQLiteColumn, userId: string) =>
  isTrue(isShared(dioramaId, isEntryOf(userId)));

export const areEntriesFor = (dioramaId: SQLiteColumn, userId: SQLiteColumn | string) =>
  and(eq(dioramaAccess.dioramaId, dioramaId), or(isEveryoneEntry, isEntryOf(userId)));

const membersOf = (
  diorama: { id: SQLiteColumn; orgId: SQLiteColumn },
  userId: SQLiteColumn | string,
) => {
  const query = new QueryBuilder();
  const sharedRoles = query
    .select({
      all: sql`json_group_array(${dioramaAccess.role} order by ${dioramaAccess.subject})`,
    })
    .from(dioramaAccess)
    .where(areEntriesFor(diorama.id, userId));
  const members = query
    .select({
      all: sql`json_group_array(json_object('userId', ${memberships.userId}, 'sharedRoles', json((${sharedRoles}))))`,
    })
    .from(memberships)
    .where(sameMembership(memberships, { userId, orgId: diorama.orgId }));
  return sql`${members}`;
};

export const memberOf = (
  diorama: { id: SQLiteColumn; orgId: SQLiteColumn },
  userId: SQLiteColumn | string,
) =>
  membersOf(diorama, userId).mapWith(
    (value: unknown): DioramaMember | undefined => membersJson.parse(value)[0],
  );

export const authorizedColumns = <
  Table extends { id: SQLiteColumn; orgId: SQLiteColumn; ownerId: SQLiteColumn },
>(
  { id, orgId, ownerId }: Table,
  userId: SQLiteColumn | string,
): Pick<Table, "id" | "orgId" | "ownerId"> & { member: ReturnType<typeof memberOf> } => ({
  id,
  orgId,
  ownerId,
  member: memberOf({ id, orgId }, userId),
});

export const isMember = (user: OrgUser) => existsIn(memberships, sameMembership(memberships, user));

export const readDataRules = async (db: Database, dioramaId: string, principal: Principal) => {
  const [row] = await db
    .select({
      ...authorizedColumns(liveDioramas, principal.id),
      currentVersionId: liveDioramas.currentVersionId,
      dataRules: dioramaVersions.dataRules,
    })
    .from(liveDioramas)
    .innerJoin(dioramaVersions, eq(dioramaVersions.id, liveDioramas.currentVersionId))
    .where(eq(liveDioramas.id, dioramaId));
  return row && { ...row, dataRules: dataRulesSchema.parse(row.dataRules) };
};

const factsJson = jsonCodec(
  z.object({
    id: z.string(),
    orgId: z.string(),
    ownerId: z.string(),
    deletedAt: z.number().nullable(),
    members: membersSchema,
  }),
);

const factsColumn = (table: typeof dioramas | typeof liveDioramas, userId: string) =>
  sql`json_object('id', ${table.id}, 'orgId', ${table.orgId}, 'ownerId', ${table.ownerId}, 'deletedAt', ${table.deletedAt}, 'members', json((${membersOf(table, userId)})))`;

export const readAccessFacts = async (
  db: Database,
  { dioramaId, principal }: Pick<DioramaAccess<DioramaAction>, "dioramaId" | "principal">,
  table: typeof dioramas | typeof liveDioramas = dioramas,
) => {
  const query = db
    .select({ facts: sql`${factsColumn(table, principal.id)}`.mapWith(String).as("facts") })
    .from(table)
    .where(eq(table.id, dioramaId));
  const [row] = await query;
  if (!row) return undefined;
  const { deletedAt, members, ...diorama } = factsJson.parse(row.facts);
  const facts: AuthorizedDiorama = {
    ...diorama,
    member: members[0],
    deletedAt: deletedAt === null ? undefined : Temporal.Instant.fromEpochMilliseconds(deletedAt),
  };
  return { diorama: facts, isUnchanged: sql`(${query}) = ${row.facts}` };
};

export const recheckAccess = async <Action extends DioramaAction>(
  db: Database,
  { principal, action, dioramaId }: DioramaAccess<Action>,
) => {
  const facts = await readAccessFacts(db, { principal, dioramaId });
  return {
    current: authorize(principal, action, facts?.diorama),
    isUnchanged: facts?.isUnchanged,
  };
};
