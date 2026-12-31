import type { SpaceAudience, SpaceList } from "../../shared/spaces.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

export const person = { one: "person", other: "people" };
export const diorama = { one: "diorama", other: "dioramas" };

export const audienceOf = (
  audience: SpaceAudience,
  { people, groups }: SpaceList,
  orgName: string,
) => {
  if (audience.type === "everyone") {
    return { type: audience.type, name: `everyone in ${orgName}`, people, includesYou: true };
  }
  const group = groups.find(({ id }) => id === audience.group_id);
  return {
    type: audience.type,
    name: withVisibleCharacters(group?.name ?? "a removed group"),
    people: group?.people ?? 0,
    includesYou: group?.includes_you ?? false,
  };
};

export const isSameAudience = (one: SpaceAudience, other: SpaceAudience) =>
  one.type === "group" && other.type === "group"
    ? one.group_id === other.group_id
    : one.type === other.type;
