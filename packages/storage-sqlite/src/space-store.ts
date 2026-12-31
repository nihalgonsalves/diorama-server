import { notFound } from "@diorama-server/core/auth/authorization";
import type { Principal } from "@diorama-server/core/auth/principal";
import { jsonCodec } from "@diorama-server/core/json-codec";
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
  spaceFromRow,
  type SpaceStore,
} from "@diorama-server/core/orgs/space-store";
import { and, desc, eq, gt, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { isSpaceOpenTo } from "./access.ts";
import { recordChangeOfEachDiorama, recordLibraryChange } from "./changes.ts";
import { ago } from "./columns.ts";
import { commitIf, type Database, retryWhileStale } from "./database.ts";
import { existsIn, isTrue, oneRow } from "./expressions.ts";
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
  existsIn(
    membershipGroups,
    and(eq(membershipGroups.groupId, groups.id), eq(membershipGroups.userId, id)),
  );

const groupFactsSchema = z.object({ id: z.string(), name: z.string(), includesActor: z.int() });

const factsJson = jsonCodec(
  z.object({
    space: z.object({ name: z.string(), groupId: z.string().nullable() }).nullable(),
    groups: z.array(groupFactsSchema),
  }),
);

/** Uses one statement, so that `isUnchanged` can run the same read again in the write's batch. */
const readFacts = async (
  db: Database,
  actor: Principal,
  { spaceId, audience }: { spaceId?: string; audience?: SpaceAudience | undefined },
) => {
  const isSpace = and(eq(spaces.id, spaceId ?? ""), eq(spaces.orgId, actor.orgId));
  const space = db
    .select({ space: sql`json_object('name', ${spaces.name}, 'groupId', ${spaces.groupId})` })
    .from(spaces)
    .where(isSpace);
  const usedGroups = db
    .select({
      all: sql`json_group_array(json_object('id', ${groups.id}, 'name', ${groups.name}, 'includesActor', ${includes(actor)}) order by ${groups.id})`,
    })
    .from(groups)
    .where(
      and(
        eq(groups.orgId, actor.orgId),
        or(
          audience?.type === "group" ? eq(groups.id, audience.groupId) : undefined,
          existsIn(spaces, and(isSpace, eq(spaces.groupId, groups.id))),
        ),
      ),
    );
  const query = db
    .select({
      facts: sql`json_object('space', json((${space})), 'groups', json((${usedGroups})))`
        .mapWith(String)
        .as("facts"),
    })
    .from(oneRow);
  const [row] = await query;
  if (!row) throw new Error("Reading a space returned no row");
  const facts = factsJson.parse(row.facts);
  const audienceOf = (read: SpaceAudience): AudienceForActor | undefined => {
    if (read.type === "everyone") return { atTheTime: read, includesActor: true };
    const group = facts.groups.find(({ id }) => id === read.groupId);
    return (
      group && {
        atTheTime: { type: "group", name: group.name },
        includesActor: group.includesActor === 1,
      }
    );
  };
  return { ...facts, audienceOf, isUnchanged: sql`(${query}) = ${row.facts}` };
};

const recordEvents = (db: Database, actor: Principal, details: OrgEventDetail[]) =>
  details.map((detail) =>
    db.insert(orgEvents).values({ orgId: actor.orgId, actorId: actor.id, detail }),
  );

const isRecentEventOf = ({ id, orgId }: Principal, { per }: { per: Temporal.Duration }) =>
  and(eq(orgEvents.orgId, orgId), eq(orgEvents.actorId, id), gt(orgEvents.createdAt, ago(per)));

export const createSqliteSpaceStore = (db: Database): SpaceStore => ({
  listSpaces: async (reader, scope) => {
    const { orgId } = reader;
    const people = db.$count(membershipGroups, eq(membershipGroups.groupId, groups.id));
    const [members, usable, listed] = await db.batch([
      db.select({ people: db.$count(memberships, eq(memberships.orgId, orgId)) }).from(oneRow),
      db
        .select({
          id: groups.id,
          name: groups.name,
          people,
          includesReader: isTrue(includes(reader)),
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
      db
        .select({
          id: spaces.id,
          name: spaces.name,
          groupId: spaces.groupId,
          dioramas: db.$count(liveDioramas, eq(liveDioramas.spaceId, spaces.id)),
        })
        .from(spaces)
        .where(
          and(eq(spaces.orgId, orgId), scope === "usable" ? isSpaceOpenTo(reader.id) : undefined),
        ),
    ]);
    return {
      people: members[0]?.people ?? 0,
      groups: usable,
      spaces: listed.map(spaceFromRow),
    };
  },

  createSpace: async (actor, spaceId, settings, creator) =>
    retryWhileStale(async () => {
      // Read this before `readFacts`. If a retry sees the ID as taken, `readFacts` then also sees the space.
      const isTaken = (await db.$count(spaces, eq(spaces.id, spaceId))) > 0;
      const { space, audienceOf, isUnchanged } = await readFacts(db, actor, {
        spaceId,
        ...settings,
      });
      const audience = audienceOf(settings.audience);
      if (!audience || (creator.type === "member" && !audience.includesActor)) return notFound;
      if (space && isSameSettings(spaceFromRow(space), settings)) return { outcome: "saved" };
      if (space || isTaken) return notFound;
      const isWithinLimit =
        creator.type === "member"
          ? lt(db.$count(orgEvents, isRecentEventOf(actor, creator.limit)), creator.limit.count)
          : undefined;
      if (isWithinLimit) {
        const [found] = await db.select({ isWithinLimit: isTrue(isWithinLimit) }).from(oneRow);
        if (found?.isWithinLimit !== true) return { outcome: "rate-limited" };
      }
      const created = await commitIf(
        db,
        and(isUnchanged, isWithinLimit),
        db.insert(spaces).values({
          id: spaceId,
          orgId: actor.orgId,
          name: settings.name,
          ...audienceColumns(settings.audience),
        }),
        ...recordEvents(db, actor, [eventOfNewSpace(spaceId, { settings, audience })]),
      );
      return created.type === "refused" ? "stale" : { outcome: "saved" };
    }),

  changeSpace: async (actor, change) =>
    retryWhileStale(async () => {
      const { spaceId } = change;
      const { space, audienceOf, isUnchanged } = await readFacts(db, actor, change);
      if (!space) return notFound;
      const from = spaceFromRow(space);
      const to = settingsAfter(change, from);
      const [fromAudience, toAudience] = [audienceOf(from.audience), audienceOf(to.audience)];
      if (!fromAudience || !toAudience) return notFound;
      const { audience, events } = compareSpace(
        spaceId,
        { settings: from, audience: fromAudience },
        { settings: to, audience: toAudience },
      );
      if (events.length === 0) return { outcome: "saved" };

      const isInSpace = eq(dioramas.spaceId, spaceId);
      const changed = await commitIf(
        db,
        isUnchanged,
        db
          .update(spaces)
          .set({ name: to.name, ...audienceColumns(to.audience) })
          .where(eq(spaces.id, spaceId)),
        ...recordEvents(db, actor, events),
        ...(audience === "changes"
          ? [
              recordChangeOfEachDiorama(db, "access", isInSpace),
              ...recordLibraryChange(db, isInSpace),
            ]
          : []),
      );
      return changed.type === "refused" ? "stale" : { outcome: "saved" };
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
      .orderBy(desc(orgEvents.createdAt), desc(sql`${orgEvents}.rowid`))
      .limit(limit)
      .offset(offset);
    return rows.map(orgEventFromRow);
  },
});
