import type {
  SpaceAudience,
  SpaceList as StoredSpaceList,
} from "@diorama-server/core/orgs/space-store";
import { typeId } from "@diorama-server/core/type-ids";

import type { SpaceList } from "../shared/spaces.ts";

const audienceSummary = (audience: SpaceAudience) =>
  audience.type === "group"
    ? { type: audience.type, group_id: typeId("grp", audience.groupId) }
    : audience;

export const spaceListFor = ({ people, groups, spaces }: StoredSpaceList): SpaceList => ({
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
});
