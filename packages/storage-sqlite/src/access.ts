import {
  type AuthorizedDiorama,
  authorize,
  type DioramaAccess,
  type Standing,
} from "@diorama-server/core/auth/authorization";
import type { DioramaAction } from "@diorama-server/core/auth/diorama-actions";
import { type DioramaOwner, dioramaOwnerSchema } from "@diorama-server/core/auth/diorama-owner";
import type { OrgUser, Principal } from "@diorama-server/core/auth/principal";
import { guestRoleSchema, heldRoleSchema } from "@diorama-server/core/auth/roles";
import { dataRulesSchema } from "@diorama-server/core/data/data-rules";
import type { Visibility } from "@diorama-server/core/dioramas/diorama-store";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { spaceAudienceRole } from "@diorama-server/core/orgs/spaces";
import { and, eq, isNotNull, or, type SQL, sql } from "drizzle-orm";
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
  membershipGroups,
  memberships,
  spaces,
} from "./schema.ts";

const standingSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("member"),
      userId: z.string(),
      heldRoles: z.array(heldRoleSchema),
    }),
    z.object({ kind: z.literal("guest"), userId: z.string(), role: guestRoleSchema }),
  ])
  .nullable() satisfies z.ZodType<Standing | null>;
const visibilitySchema = z.enum(["everyone", "people", "private"]);

const standingJson = jsonCodec(standingSchema);

type SpaceColumn = { spaceId: SQLiteColumn };

type OwnerColumns = SpaceColumn & { ownerId: SQLiteColumn };

type DioramaColumns = SpaceColumn & { id: SQLiteColumn; orgId: SQLiteColumn };

const ownerJson = jsonCodec(dioramaOwnerSchema);

const ownerJsonOf = ({ ownerId, spaceId }: OwnerColumns) =>
  sql`case when ${isNotNull(ownerId)} then json_object('type', 'person', 'userId', ${ownerId}) when ${isNotNull(spaceId)} then json_object('type', 'space', 'spaceId', ${spaceId}) end`;

/** Null where an outer join finds no diorama. */
export const ownerOf = (diorama: OwnerColumns) =>
  ownerJsonOf(diorama).mapWith((value: unknown): DioramaOwner => ownerJson.parse(value));

const isOwningSpace = ({ spaceId }: SpaceColumn) => eq(spaces.id, spaceId);
const isOpenToEveryone = eq(spaces.audience, "everyone");

/** A condition on `spaces` that doesn't check that the user is in the space's org. */
export const isSpaceOpenTo = (userId: SQLiteColumn | string) =>
  or(
    isOpenToEveryone,
    existsIn(
      membershipGroups,
      and(eq(membershipGroups.groupId, spaces.groupId), eq(membershipGroups.userId, userId)),
    ),
  );

export const isUsableBy = (principal: Principal) =>
  and(eq(spaces.orgId, principal.orgId), isSpaceOpenTo(principal.id));

/** Doesn't check that the user is in the diorama's org. */
export const isInSpaceAudience = (diorama: SpaceColumn, userId: SQLiteColumn | string) =>
  existsIn(spaces, and(isOwningSpace(diorama), isSpaceOpenTo(userId)));

export const isEveryoneEntry = eq(dioramaAccess.subject, "everyone");
export const isEntryOf = (userId: SQLiteColumn | string) =>
  and(eq(dioramaAccess.subject, "person"), eq(dioramaAccess.userId, userId));

const isShared = (dioramaId: SQLiteColumn, entry: SQL | undefined) =>
  existsIn(dioramaAccess, and(eq(dioramaAccess.dioramaId, dioramaId), entry));

export const visibilityOf = (diorama: Pick<DioramaColumns, "id" | "spaceId">) =>
  sql`case when ${or(existsIn(spaces, and(isOwningSpace(diorama), isOpenToEveryone)), isShared(diorama.id, isEveryoneEntry))} then 'everyone' when ${or(isNotNull(diorama.spaceId), isShared(diorama.id, eq(dioramaAccess.subject, "person")), existsIn(guestAccess, eq(guestAccess.dioramaId, diorama.id)))} then 'people' else 'private' end`.mapWith(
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

const standingJsonOf = (diorama: DioramaColumns, userId: SQLiteColumn | string) => {
  const query = new QueryBuilder();
  const entryRoles = query
    .select({
      all: sql`json_group_array(${dioramaAccess.role} order by ${dioramaAccess.subject})`,
    })
    .from(dioramaAccess)
    .where(areEntriesFor(diorama.id, userId));
  const heldRoles = sql`json(case when ${isInSpaceAudience(diorama, userId)} then json_insert((${entryRoles}), '$[#]', ${spaceAudienceRole}) else (${entryRoles}) end)`;
  const member = query
    .select({
      standing: sql`json_object('kind', 'member', 'userId', ${memberships.userId}, 'heldRoles', ${heldRoles})`,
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

export const standingOf = (diorama: DioramaColumns, userId: SQLiteColumn | string) =>
  standingJsonOf(diorama, userId).mapWith(
    (value: unknown): Standing | undefined => standingJson.parse(value) ?? undefined,
  );

export const authorizedColumns = <Table extends DioramaColumns & OwnerColumns>(
  diorama: Table,
  userId: SQLiteColumn | string,
): Pick<Table, "id" | "orgId"> & {
  owner: ReturnType<typeof ownerOf>;
  standing: ReturnType<typeof standingOf>;
} => ({
  id: diorama.id,
  orgId: diorama.orgId,
  owner: ownerOf(diorama),
  standing: standingOf(diorama, userId),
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
    owner: dioramaOwnerSchema,
    deletedAt: z.number().nullable(),
    standing: standingSchema,
  }),
);

const factsColumn = (table: typeof dioramas | typeof liveDioramas, userId: string) =>
  sql`json_object('id', ${table.id}, 'orgId', ${table.orgId}, 'owner', json(${ownerJsonOf(table)}), 'deletedAt', ${table.deletedAt}, 'standing', json(${standingJsonOf(table, userId)}))`;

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
