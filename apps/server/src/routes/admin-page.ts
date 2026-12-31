import { displayName } from "@diorama-server/core/auth/display-names";
import type { OrgSession } from "@diorama-server/core/auth/session-store";
import type { OrgEvent } from "@diorama-server/core/orgs/org-events";
import type { SpaceAudience, SpaceListScope } from "@diorama-server/core/orgs/space-store";
import type { Services } from "@diorama-server/core/services";
import { typeId } from "@diorama-server/core/type-ids";

import type { PagedInput } from "../shared/library.ts";
import type { OrgEventSummary, SpaceList, SpaceAudienceInput } from "../shared/spaces.ts";

const eventsPerPage = 50;

const audienceSummary = (audience: SpaceAudience) =>
  audience.type === "group"
    ? { type: audience.type, group_id: typeId("grp", audience.groupId) }
    : audience;

export const audienceFrom = (audience: SpaceAudienceInput): SpaceAudience =>
  audience.type === "group" ? { type: audience.type, groupId: audience.group_id } : audience;

export const createSpacesData =
  ({ spacesFor }: { spacesFor: Services["spacesFor"] }) =>
  async (session: OrgSession, orgId: string, scope: SpaceListScope) => {
    const listed = await spacesFor(session, orgId).list(scope);
    if (listed.outcome === "not-found") return listed;
    const { people, groups, spaces } = listed;
    const list: SpaceList = {
      people,
      groups: groups.map((group) => ({
        id: typeId("grp", group.id),
        name: group.name,
        people: group.people,
        includes_you: group.includesReader,
      })),
      spaces: spaces.map(({ id, name, audience, dioramas }) => ({
        id: typeId("spc", id),
        name,
        audience: audienceSummary(audience),
        dioramas,
      })),
    };
    return { outcome: "listed" as const, list };
  };

export type SpacesData = ReturnType<typeof createSpacesData>;

const eventSummary = ({ id, actor, createdAt, detail }: OrgEvent): OrgEventSummary => ({
  id,
  actor: actor
    ? {
        type: "account",
        user_id: typeId("usr", actor.id),
        name: displayName(actor.name ?? null) ?? undefined,
        email: actor.email,
      }
    : { type: "deleted" },
  created_at: createdAt.toString(),
  detail,
});

export const createActivityData =
  ({ spacesFor }: { spacesFor: Services["spacesFor"] }) =>
  async (session: OrgSession, { page = 1 }: PagedInput) => {
    const listed = await spacesFor(session, session.principal.orgId).listEvents({
      limit: eventsPerPage,
      offset: (page - 1) * eventsPerPage,
    });
    return listed.outcome === "not-found"
      ? listed
      : {
          outcome: listed.outcome,
          events: listed.events.map(eventSummary),
          hasNext: listed.hasNext,
        };
  };

export type ActivityData = ReturnType<typeof createActivityData>;
