import type { NotFound } from "../auth/authorization.ts";
import type { Principal } from "../auth/principal.ts";

import type { OrgEvent } from "./org-events.ts";

export type SpaceAudience = { type: "everyone" } | { type: "group"; groupId: string };

export type SpaceSettings = { name: string; audience: SpaceAudience };

export const audienceColumns = (audience: SpaceAudience) => ({
  audience: audience.type,
  groupId: audience.type === "group" ? audience.groupId : null,
});

export const spaceFromRow = <Row extends { groupId: string | null }>({ groupId, ...row }: Row) => {
  const audience: SpaceAudience =
    groupId === null ? { type: "everyone" } : { type: "group", groupId };
  return { ...row, audience };
};

export type SpaceSummary = SpaceSettings & { id: string; dioramas: number };

export type AudienceGroup = {
  id: string;
  name: string;
  people: number;
  includesReader: boolean;
};

export type SpaceList = {
  people: number;
  groups: AudienceGroup[];
  spaces: SpaceSummary[];
};

export type SpaceChange = {
  spaceId: string;
  name?: string | undefined;
  audience?: SpaceAudience | undefined;
};

export type SpaceStore = {
  listSpaces: (reader: Principal) => Promise<SpaceList>;
  createSpace: (
    actor: Principal,
    spaceId: string,
    settings: SpaceSettings,
  ) => Promise<{ outcome: "saved" } | { outcome: "id-taken" } | NotFound>;
  changeSpace: (actor: Principal, change: SpaceChange) => Promise<{ outcome: "saved" } | NotFound>;
  listEvents: (orgId: string, page: { limit: number; offset: number }) => Promise<OrgEvent[]>;
};
