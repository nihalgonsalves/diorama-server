import {
  type DioramaAccess,
  type AuthorizedDiorama,
  authorize,
  type Standing,
} from "@diorama-server/core/auth/authorization";
import type { DioramaAction } from "@diorama-server/core/auth/diorama-actions";
import { type DioramaOwner, dioramaOwnerSchema } from "@diorama-server/core/auth/diorama-owner";
import type { Principal } from "@diorama-server/core/auth/principal";
import { guestRoleSchema, heldRoleSchema } from "@diorama-server/core/auth/roles";
import { dataRulesSchema } from "@diorama-server/core/data/data-rules";
import type { Visibility } from "@diorama-server/core/dioramas/diorama-store";
import { spaceAudienceRole } from "@diorama-server/core/orgs/spaces";
import { and, eq, inArray, isNotNull, or, type SQL, sql } from "drizzle-orm";
import { type PgColumn, QueryBuilder } from "drizzle-orm/pg-core";
import { z } from "zod";

import { isGuestRow, sameMembership } from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { existsIn } from "./expressions.ts";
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

const rowSchema = z.object({ standing: standingSchema });

type SpaceColumn = { spaceId: PgColumn };

type OwnerColumns = SpaceColumn & { ownerId: PgColumn };

type DioramaColumns = SpaceColumn & { id: PgColumn; orgId: PgColumn };

/** Null where an outer join finds no diorama. */
export const ownerOf = ({ ownerId, spaceId }: OwnerColumns) =>
  sql`case when ${isNotNull(ownerId)} then json_build_object('type', 'person', 'userId', ${ownerId}) when ${isNotNull(spaceId)} then json_build_object('type', 'space', 'spaceId', ${spaceId}) end`.mapWith(
    (value: unknown): DioramaOwner => dioramaOwnerSchema.parse(value),
  );

const isOwningSpace = ({ spaceId }: SpaceColumn) => eq(spaces.id, spaceId);
const isOpenToEveryone = eq(spaces.audience, "everyone");

/** A condition on `spaces` that doesn't check that the user is in the space's org. */
export const isSpaceOpenTo = (userId: PgColumn | string) =>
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
export const isInSpaceAudience = (diorama: SpaceColumn, userId: PgColumn | string) =>
  existsIn(spaces, and(isOwningSpace(diorama), isSpaceOpenTo(userId)));

export const isEveryoneEntry = eq(dioramaAccess.subject, "everyone");
export const isEntryOf = (userId: PgColumn | string) =>
  and(eq(dioramaAccess.subject, "person"), eq(dioramaAccess.userId, userId));

const isShared = (dioramaId: PgColumn, entry: SQL | undefined) =>
  existsIn(dioramaAccess, and(eq(dioramaAccess.dioramaId, dioramaId), entry));

export const visibilityOf = (diorama: Pick<DioramaColumns, "id" | "spaceId">) =>
  sql<Visibility>`case when ${or(existsIn(spaces, and(isOwningSpace(diorama), isOpenToEveryone)), isShared(diorama.id, isEveryoneEntry))} then 'everyone' when ${or(isNotNull(diorama.spaceId), isShared(diorama.id, eq(dioramaAccess.subject, "person")), existsIn(guestAccess, eq(guestAccess.dioramaId, diorama.id)))} then 'people' else 'private' end`;

export const hasOwnEntry = (dioramaId: PgColumn, userId: string) =>
  sql<boolean>`${or(isShared(dioramaId, isEntryOf(userId)), existsIn(guestAccess, isGuestRow(dioramaId, userId)))}`;

export const areEntriesFor = (dioramaId: PgColumn, userId: PgColumn | string) =>
  and(eq(dioramaAccess.dioramaId, dioramaId), or(isEveryoneEntry, isEntryOf(userId)));

export const standingOf = (diorama: DioramaColumns, userId: PgColumn | string) => {
  const query = new QueryBuilder();
  const entryRoles = query
    .select({ role: dioramaAccess.role })
    .from(dioramaAccess)
    .where(areEntriesFor(diorama.id, userId));
  const heldRoles = sql`array(${entryRoles}) || case when ${isInSpaceAudience(diorama, userId)} then array[${spaceAudienceRole}::text] else array[]::text[] end`;
  const member = query
    .select({
      standing: sql`json_build_object('kind', 'member', 'userId', ${memberships.userId}, 'heldRoles', ${heldRoles})`,
    })
    .from(memberships)
    .where(sameMembership(memberships, { userId, orgId: diorama.orgId }));
  const guest = query
    .select({
      standing: sql`json_build_object('kind', 'guest', 'userId', ${guestAccess.userId}, 'role', ${guestAccess.role})`,
    })
    .from(guestAccess)
    .where(isGuestRow(diorama.id, userId));
  // In an object, as Drizzle doesn't map a null.
  return sql`json_build_object('standing', coalesce((${member}), (${guest})))`.mapWith(
    (value: unknown): Standing | undefined => rowSchema.parse(value).standing ?? undefined,
  );
};

export const authorizedColumns = <Table extends DioramaColumns & OwnerColumns>(
  diorama: Table,
  userId: PgColumn | string,
): Pick<Table, "id" | "orgId"> & {
  owner: ReturnType<typeof ownerOf>;
  standing: ReturnType<typeof standingOf>;
} => ({
  id: diorama.id,
  orgId: diorama.orgId,
  owner: ownerOf(diorama),
  standing: standingOf(diorama, userId),
});

export const isMember = ({ id: userId, orgId }: Principal) =>
  existsIn(memberships, sameMembership(memberships, { userId, orgId }));

export const readDataRules = async (
  db: Database | Transaction,
  dioramaId: string,
  principal: Principal,
) => {
  const [row] = await db
    .select({
      ...authorizedColumns(liveDioramas, principal.id),
      dataRules: dioramaVersions.dataRules,
    })
    .from(liveDioramas)
    .innerJoin(dioramaVersions, eq(dioramaVersions.id, liveDioramas.currentVersionId))
    .where(eq(liveDioramas.id, dioramaId));
  return row && { ...row, dataRules: dataRulesSchema.parse(row.dataRules) };
};

const currentDiorama = async (
  tx: Transaction,
  { dioramaId, principal }: DioramaAccess<DioramaAction>,
): Promise<AuthorizedDiorama | undefined> => {
  const [row] = await tx
    .select({
      ...authorizedColumns(dioramas, principal.id),
      deletedAt: dioramas.deletedAt,
    })
    .from(dioramas)
    .where(eq(dioramas.id, dioramaId));
  return row && { ...row, deletedAt: row.deletedAt ?? undefined };
};

export const holdDioramaUntilTransactionEnds = async (
  tx: Transaction,
  dioramaId: string,
): Promise<"held" | "purged"> => {
  const [diorama] = await tx
    .select({ id: dioramas.id })
    .from(dioramas)
    .where(eq(dioramas.id, dioramaId))
    .for("key share");
  return diorama ? "held" : "purged";
};

/** Call before locking a diorama: ending a membership locks in that order. */
export const lockMembers = async (
  tx: Transaction,
  orgId: string,
  userIds: string[],
  lock: "key share" | "share" = "key share",
) => {
  const members = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), inArray(memberships.userId, userIds)))
    .orderBy(memberships.userId)
    .for(lock);
  return new Set(members.map(({ userId }) => userId));
};

/**
 * Decides again in the transaction that writes. The locks make a concurrent revocation either
 * commit first, which the last statement then sees, or wait until `tx` ends.
 */
export const recheckAccess = async <Action extends DioramaAction>(
  tx: Transaction,
  access: DioramaAccess<Action>,
  dioramaLock: "share" | "no key update",
) => {
  const { dioramaId, principal, action } = access;
  // A sign-in updates the membership before it replaces the groups, and only "share" waits for that.
  await lockMembers(tx, principal.orgId, [principal.id], "share");
  await tx
    .select({ id: dioramas.id })
    .from(dioramas)
    .where(eq(dioramas.id, dioramaId))
    .for(dioramaLock);
  return authorize(principal, action, await currentDiorama(tx, access));
};
