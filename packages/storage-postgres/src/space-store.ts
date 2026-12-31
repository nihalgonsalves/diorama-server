import { notFound } from "@diorama-server/core/auth/authorization";
import type { Principal } from "@diorama-server/core/auth/principal";
import {
  type AudienceAtTheTime,
  type OrgEventDetail,
  orgEventFromRow,
} from "@diorama-server/core/orgs/org-events";
import {
  compareSpace,
  eventOfNewSpace,
  settingsAfter,
} from "@diorama-server/core/orgs/space-changes";
import {
  audienceColumns,
  type SpaceAudience,
  spaceFromRow,
  type SpaceStore,
} from "@diorama-server/core/orgs/space-store";
import { and, desc, eq, or } from "drizzle-orm";

import { isSpaceOpenTo } from "./access.ts";
import { librariesWith, notifyChanges } from "./change-feed.ts";
import { lockPageDataOfEach } from "./data-store.ts";
import type { Database, Transaction } from "./database.ts";
import { existsIn, falseIfNull } from "./expressions.ts";
import {
  dioramas,
  groups,
  liveDioramas,
  membershipGroups,
  memberships,
  orgEvents,
  spaces,
  users,
} from "./schema.ts";

const includes = ({ id }: Principal) =>
  falseIfNull(
    existsIn(
      membershipGroups,
      and(eq(membershipGroups.groupId, groups.id), eq(membershipGroups.userId, id)),
    ),
  );

const readAudience = async (
  tx: Transaction,
  actor: Principal,
  audience: SpaceAudience,
): Promise<{ atTheTime: AudienceAtTheTime; includesActor: boolean } | undefined> => {
  if (audience.type === "everyone") return { atTheTime: audience, includesActor: true };
  const [group] = await tx
    .select({ name: groups.name, includesActor: includes(actor) })
    .from(groups)
    .where(and(eq(groups.id, audience.groupId), eq(groups.orgId, actor.orgId)));
  return (
    group && {
      atTheTime: { type: "group", name: group.name },
      includesActor: group.includesActor,
    }
  );
};

const recordEvents = async (tx: Transaction, actor: Principal, details: OrgEventDetail[]) => {
  await tx
    .insert(orgEvents)
    .values(details.map((detail) => ({ orgId: actor.orgId, actorId: actor.id, detail })));
};

const lockDioramasIn = async (tx: Transaction, spaceId: string) => {
  const inSpace = await tx
    .select({ id: dioramas.id })
    .from(dioramas)
    .where(eq(dioramas.spaceId, spaceId))
    .orderBy(dioramas.id)
    .for("no key update");
  return inSpace.map(({ id }) => id);
};

export const createPostgresSpaceStore = (db: Database): SpaceStore => ({
  listSpaces: async (reader, scope) =>
    db.transaction(
      async (tx) => {
        const { orgId } = reader;
        return {
          people: await tx.$count(memberships, eq(memberships.orgId, orgId)),
          groups: await tx
            .select({
              id: groups.id,
              name: groups.name,
              people: tx.$count(membershipGroups, eq(membershipGroups.groupId, groups.id)),
              includesReader: includes(reader),
            })
            .from(groups)
            .where(
              and(
                eq(groups.orgId, orgId),
                scope === "usable"
                  ? includes(reader)
                  : or(
                      existsIn(membershipGroups, eq(membershipGroups.groupId, groups.id)),
                      existsIn(spaces, eq(spaces.groupId, groups.id)),
                    ),
              ),
            ),
          spaces: (
            await tx
              .select({
                id: spaces.id,
                name: spaces.name,
                groupId: spaces.groupId,
                dioramas: tx.$count(liveDioramas, eq(liveDioramas.spaceId, spaces.id)),
              })
              .from(spaces)
              .where(
                and(
                  eq(spaces.orgId, orgId),
                  scope === "usable" ? isSpaceOpenTo(reader.id) : undefined,
                ),
              )
          ).map(spaceFromRow),
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),

  createSpace: async (actor, spaceId, settings, creator) =>
    db.transaction(async (tx) => {
      const audience = await readAudience(tx, actor, settings.audience);
      if (!audience || (creator === "member" && !audience.includesActor)) return notFound;
      const [space] = await tx
        .insert(spaces)
        .values({
          id: spaceId,
          orgId: actor.orgId,
          name: settings.name,
          ...audienceColumns(settings.audience),
        })
        .onConflictDoNothing()
        .returning({ id: spaces.id });
      if (space) {
        await recordEvents(tx, actor, [
          eventOfNewSpace(spaceId, { settings, audience: audience.atTheTime }),
        ]);
      }
      return { outcome: "saved" };
    }),

  changeSpace: async (actor, change) =>
    db.transaction(async (tx) => {
      const { spaceId } = change;
      const [stored] = await tx
        .select({ name: spaces.name, groupId: spaces.groupId })
        .from(spaces)
        .where(and(eq(spaces.id, spaceId), eq(spaces.orgId, actor.orgId)))
        .for("no key update");
      if (!stored) return notFound;
      const from = spaceFromRow(stored);
      const to = settingsAfter(change, from);
      const fromAudience = await readAudience(tx, actor, from.audience);
      const toAudience = await readAudience(tx, actor, to.audience);
      if (!fromAudience || !toAudience) return notFound;
      const { audience, events } = compareSpace(
        spaceId,
        { settings: from, audience: fromAudience.atTheTime },
        { settings: to, audience: toAudience.atTheTime },
      );
      if (events.length === 0) return { outcome: "saved" };

      const dioramaIds = audience === "changes" ? await lockDioramasIn(tx, spaceId) : [];
      await tx
        .update(spaces)
        .set({ name: to.name, ...audienceColumns(to.audience) })
        .where(eq(spaces.id, spaceId));
      if (dioramaIds.length > 0) {
        // Page data writes read access after they take this lock, so later ones see the change.
        await lockPageDataOfEach(tx, dioramaIds);
        await notifyChanges(tx, [
          ...dioramaIds.map((subjectId) => ({ subjectId, topic: "access" as const })),
          ...(await librariesWith(tx, dioramaIds)),
        ]);
      }
      await recordEvents(tx, actor, events);
      return { outcome: "saved" };
    }),

  listEvents: async (orgId, { limit, offset }) => {
    const rows = await db
      .select({
        id: orgEvents.id,
        actorId: users.id,
        actorName: users.name,
        actorEmail: users.email,
        createdAt: orgEvents.createdAt,
        detail: orgEvents.detail,
      })
      .from(orgEvents)
      .leftJoin(users, eq(users.id, orgEvents.actorId))
      .where(eq(orgEvents.orgId, orgId))
      .orderBy(desc(orgEvents.createdAt), desc(orgEvents.id))
      .limit(limit)
      .offset(offset);
    return rows.map(orgEventFromRow);
  },
});
