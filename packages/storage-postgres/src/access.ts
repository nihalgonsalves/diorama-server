import {
  type DioramaAccess,
  type AuthorizedDiorama,
  authorize,
  type Standing,
} from "@diorama-server/core/auth/authorization";
import type { DioramaAction } from "@diorama-server/core/auth/diorama-actions";
import type { Principal } from "@diorama-server/core/auth/principal";
import { guestRoleSchema, sharedRoleSchema } from "@diorama-server/core/auth/roles";
import { dataRulesSchema } from "@diorama-server/core/data/data-rules";
import type { Visibility } from "@diorama-server/core/dioramas/diorama-store";
import { and, eq, inArray, or, type SQL, sql } from "drizzle-orm";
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

const rowSchema = z.object({ standing: standingSchema });

export const isEveryoneEntry = eq(dioramaAccess.subject, "everyone");
export const isEntryOf = (userId: PgColumn | string) =>
  and(eq(dioramaAccess.subject, "person"), eq(dioramaAccess.userId, userId));

const isShared = (dioramaId: PgColumn, entry: SQL | undefined) =>
  existsIn(dioramaAccess, and(eq(dioramaAccess.dioramaId, dioramaId), entry));

export const visibilityOf = (dioramaId: PgColumn) =>
  sql<Visibility>`case when ${isShared(dioramaId, isEveryoneEntry)} then 'everyone' when ${or(isShared(dioramaId, eq(dioramaAccess.subject, "person")), existsIn(guestAccess, eq(guestAccess.dioramaId, dioramaId)))} then 'people' else 'private' end`;

export const hasOwnEntry = (dioramaId: PgColumn, userId: string) =>
  sql<boolean>`${or(isShared(dioramaId, isEntryOf(userId)), existsIn(guestAccess, isGuestRow(dioramaId, userId)))}`;

export const areEntriesFor = (dioramaId: PgColumn, userId: PgColumn | string) =>
  and(eq(dioramaAccess.dioramaId, dioramaId), or(isEveryoneEntry, isEntryOf(userId)));

export const standingOf = (
  diorama: { id: PgColumn; orgId: PgColumn },
  userId: PgColumn | string,
) => {
  const query = new QueryBuilder();
  const sharedRoles = query
    .select({ role: dioramaAccess.role })
    .from(dioramaAccess)
    .where(areEntriesFor(diorama.id, userId));
  const member = query
    .select({
      standing: sql`json_build_object('kind', 'member', 'userId', ${memberships.userId}, 'sharedRoles', array(${sharedRoles}))`,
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

export const authorizedColumns = <
  Table extends { id: PgColumn; orgId: PgColumn; ownerId: PgColumn },
>(
  { id, orgId, ownerId }: Table,
  userId: PgColumn | string,
): Pick<Table, "id" | "orgId" | "ownerId"> & { standing: ReturnType<typeof standingOf> } => ({
  id,
  orgId,
  ownerId,
  standing: standingOf({ id, orgId }, userId),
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
export const lockMembers = async (tx: Transaction, orgId: string, userIds: string[]) => {
  const members = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), inArray(memberships.userId, userIds)))
    .orderBy(memberships.userId)
    .for("key share");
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
  await lockMembers(tx, principal.orgId, [principal.id]);
  await tx
    .select({ id: dioramas.id })
    .from(dioramas)
    .where(eq(dioramas.id, dioramaId))
    .for(dioramaLock);
  return authorize(principal, action, await currentDiorama(tx, access));
};
