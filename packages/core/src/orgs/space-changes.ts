import type { AudienceAtTheTime, OrgEventDetail } from "./org-events.ts";
import type { SpaceAudience, SpaceChange, SpaceSettings } from "./space-store.ts";

export type AudienceForActor = { atTheTime: AudienceAtTheTime; includesActor: boolean };

export type SpaceState = { settings: SpaceSettings; audience: AudienceForActor };

const isSameAudience = (one: SpaceAudience, other: SpaceAudience) =>
  one.type === "group"
    ? other.type === "group" && one.groupId === other.groupId
    : other.type === "everyone";

export const isSameSettings = (one: SpaceSettings, other: SpaceSettings) =>
  one.name === other.name && isSameAudience(one.audience, other.audience);

export const eventOfNewSpace = (
  spaceId: string,
  { settings, audience }: SpaceState,
): OrgEventDetail => ({
  type: "space-created",
  spaceId,
  name: settings.name,
  audience: audience.atTheTime,
});

export const settingsAfter = (change: SpaceChange, stored: SpaceSettings): SpaceSettings => ({
  name: change.name ?? stored.name,
  audience: change.audience ?? stored.audience,
});

export const compareSpace = (
  spaceId: string,
  from: SpaceState,
  to: SpaceState,
): { audience: "changes" | "stays"; events: OrgEventDetail[] } => {
  const { name } = to.settings;
  const isRenamed = name !== from.settings.name;
  const changesAudience = !isSameAudience(from.settings.audience, to.settings.audience);
  return {
    audience: changesAudience ? "changes" : "stays",
    events: [
      ...(isRenamed
        ? [{ type: "space-renamed" as const, spaceId, from: from.settings.name, to: name }]
        : []),
      ...(changesAudience
        ? [
            {
              type: "space-audience-changed" as const,
              spaceId,
              name,
              from: from.audience.atTheTime,
              to: to.audience.atTheTime,
              actorGainedAccess: !from.audience.includesActor && to.audience.includesActor,
            },
          ]
        : []),
    ],
  };
};
