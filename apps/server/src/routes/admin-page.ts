import { displayName } from "@diorama-server/core/auth/display-names";
import type { OrgSession } from "@diorama-server/core/auth/session-store";
import type { OrgEvent } from "@diorama-server/core/orgs/org-events";
import type { SpaceAudience, SpaceListScope } from "@diorama-server/core/orgs/space-store";
import type { Services } from "@diorama-server/core/services";
import { typeId } from "@diorama-server/core/type-ids";

import { spaceListFor } from "../mcp/space-list.ts";
import type { PagedInput } from "../shared/library.ts";
import type { OrgEventSummary, SpaceAudienceInput } from "../shared/spaces.ts";

const eventsPerPage = 50;

export const audienceFrom = (audience: SpaceAudienceInput): SpaceAudience =>
  audience.type === "group" ? { type: audience.type, groupId: audience.group_id } : audience;

export const createSpacesData =
  ({ spacesFor }: { spacesFor: Services["spacesFor"] }) =>
  async (session: OrgSession, orgId: string, scope: SpaceListScope) => {
    const listed = await spacesFor(session, orgId).list(scope);
    if (listed.outcome === "not-found") return listed;
    return { outcome: listed.outcome, org: listed.org, list: spaceListFor(listed) };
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
          org: listed.org,
          events: listed.events.map(eventSummary),
          hasNext: listed.hasNext,
        };
  };

export type ActivityData = ReturnType<typeof createActivityData>;
