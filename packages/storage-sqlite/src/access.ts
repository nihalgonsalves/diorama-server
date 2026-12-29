import {
  type AuthorizedDiorama,
  authorize,
  type DioramaAccess,
  type Standing,
} from "@diorama-server/core/auth/authorization";
import type { DioramaAction } from "@diorama-server/core/auth/diorama-actions";
import type { OrgUser, Principal } from "@diorama-server/core/auth/principal";
import { guestRoleSchema, sharedRoleSchema } from "@diorama-server/core/auth/roles";
import { dataRulesSchema } from "@diorama-server/core/data/data-rules";
import type { Visibility } from "@diorama-server/core/dioramas/diorama-store";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { and, eq, or, type SQL, sql } from "drizzle-orm";
import { QueryBuilder, type SQLiteColumn } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import { isGuestRow, sameMembership } from "./columns.ts";
import type { Database } from "./database.ts";
import { existsIn, isTrue } from "./expressions.ts";
import {
  dioramaAccess,
  dioramas,
  dioramaVersions,
  guestAccess,
  liveDioramas,
  memberships,
} from "./schema.ts";

const standingSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("member"),
      userId: z.string(),
      sharedRoles: z.array(sharedRoleSchema),
    }),
    z.object({ kind: z.literal("guest"), userId: z.string(), role: guestRoleSchema }),
  ])
  .nullable() satisfies z.ZodType<Standing | null>;
const visibilitySchema = z.enum(["everyone", "people", "private"]);

const standingJson = jsonCodec(standingSchema);

export const isEveryoneEntry = eq(dioramaAccess.subject, "everyone");
export const isEntryOf = (userId: SQLiteColumn | string) =>
  and(eq(dioramaAccess.subject, "person"), eq(dioramaAccess.userId, userId));

const isShared = (dioramaId: SQLiteColumn, entry: SQL | undefined) =>
  existsIn(dioramaAccess, and(eq(dioramaAccess.dioramaId, dioramaId), entry));

export const visibilityOf = (dioramaId: SQLiteColumn) =>
  sql`case when ${isShared(dioramaId, isEveryoneEntry)} then 'everyone' when ${or(isShared(dioramaId, eq(dioramaAccess.subject, "person")), existsIn(guestAccess, eq(guestAccess.dioramaId, dioramaId)))} then 'people' else 'private' end`.mapWith(
    (value: unknown): Visibility => visibilitySchema.parse(value),
  );

export const hasOwnEntry = (dioramaId: SQLiteColumn, userId: string) =>
  isTrue(
    or(
      isShared(dioramaId, isEntryOf(userId)),
      existsIn(guestAccess, isGuestRow(dioramaId, userId)),
    ),
  );

export const areEntriesFor = (dioramaId: SQLiteColumn, userId: SQLiteColumn | string) =>
  and(eq(dioramaAccess.dioramaId, dioramaId), or(isEveryoneEntry, isEntryOf(userId)));

const standingJsonOf = (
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
  const member = query
    .select({
      standing: sql`json_object('kind', 'member', 'userId', ${memberships.userId}, 'sharedRoles', json((${sharedRoles})))`,
    })
    .from(memberships)
    .where(sameMembership(memberships, { userId, orgId: diorama.orgId }));
  const guest = query
    .select({
      standing: sql`json_object('kind', 'guest', 'userId', ${guestAccess.userId}, 'role', ${guestAccess.role})`,
    })
    .from(guestAccess)
    .where(isGuestRow(diorama.id, userId));
  // JSON's null, as Drizzle doesn't map SQL's.
  return sql`coalesce((${member}), (${guest}), 'null')`;
};

export const standingOf = (
  diorama: { id: SQLiteColumn; orgId: SQLiteColumn },
  userId: SQLiteColumn | string,
) =>
  standingJsonOf(diorama, userId).mapWith(
    (value: unknown): Standing | undefined => standingJson.parse(value) ?? undefined,
  );

export const authorizedColumns = <
  Table extends { id: SQLiteColumn; orgId: SQLiteColumn; ownerId: SQLiteColumn },
>(
  { id, orgId, ownerId }: Table,
  userId: SQLiteColumn | string,
): Pick<Table, "id" | "orgId" | "ownerId"> & { standing: ReturnType<typeof standingOf> } => ({
  id,
  orgId,
  ownerId,
  standing: standingOf({ id, orgId }, userId),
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
    standing: standingSchema,
  }),
);

const factsColumn = (table: typeof dioramas | typeof liveDioramas, userId: string) =>
  sql`json_object('id', ${table.id}, 'orgId', ${table.orgId}, 'ownerId', ${table.ownerId}, 'deletedAt', ${table.deletedAt}, 'standing', json(${standingJsonOf(table, userId)}))`;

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
  const { deletedAt, standing, ...diorama } = factsJson.parse(row.facts);
  const facts: AuthorizedDiorama = {
    ...diorama,
    standing: standing ?? undefined,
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
