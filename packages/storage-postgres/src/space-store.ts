import { notFound } from "@diorama-server/core/auth/authorization";
import type { Principal } from "@diorama-server/core/auth/principal";
import { type OrgEventDetail, orgEventFromRow } from "@diorama-server/core/orgs/org-events";
import {
  compareSpace,
  eventOfNewSpace,
  isSameSettings,
  type AudienceForActor,
  settingsAfter,
} from "@diorama-server/core/orgs/space-changes";
import {
  audienceColumns,
  type SpaceAudience,
  type SpaceCreator,
  spaceFromRow,
  type SpaceStore,
} from "@diorama-server/core/orgs/space-store";
import { and, desc, eq, gt, or } from "drizzle-orm";

import { isSpaceOpenTo } from "./access.ts";
import { librariesWith, notifyChanges } from "./change-feed.ts";
import { ago } from "./columns.ts";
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
): Promise<AudienceForActor | undefined> => {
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

const checkLimit = async (
  tx: Transaction,
  { id, orgId }: Principal,
  creator: SpaceCreator,
): Promise<"within" | "over"> => {
  if (creator.type === "admin") return "within";
  const { count, per } = creator.limit;
  // Makes one person's creations wait for each other, so that they can't pass the limit together.
  await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, id)))
    .for("no key update");
  const recent = await tx.$count(
    orgEvents,
    and(eq(orgEvents.orgId, orgId), eq(orgEvents.actorId, id), gt(orgEvents.createdAt, ago(per))),
  );
  return recent < count ? "within" : "over";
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
      if (!audience || (creator.type === "member" && !audience.includesActor)) return notFound;
      const limit = await checkLimit(tx, actor, creator);
      const [space] =
        limit === "over"
          ? []
          : await tx
              .insert(spaces)
              .values({
                id: spaceId,
                orgId: actor.orgId,
                name: settings.name,
                ...audienceColumns(settings.audience),
              })
              .onConflictDoNothing({ target: spaces.id })
              .returning({ id: spaces.id });
      if (!space) {
        const [existing] = await tx
          .select({ name: spaces.name, groupId: spaces.groupId })
          .from(spaces)
          .where(and(eq(spaces.id, spaceId), eq(spaces.orgId, actor.orgId)));
        if (existing && isSameSettings(spaceFromRow(existing), settings)) {
          return { outcome: "saved" };
        }
        return limit === "over" ? { outcome: "rate-limited" } : notFound;
      }
      await recordEvents(tx, actor, [eventOfNewSpace(spaceId, { settings, audience })]);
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
        { settings: from, audience: fromAudience },
        { settings: to, audience: toAudience },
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
