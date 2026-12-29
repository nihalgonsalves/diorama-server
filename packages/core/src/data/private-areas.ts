import type { Person } from "../sharing/sharing-store.ts";
import { typeId } from "../type-ids.ts";

import type { DataUsage } from "./data-quotas.ts";

export type PrivateUsage = DataUsage & { userId: string };

export type PrivateArea = Person & DataUsage;

export const withPeople = (
  areas: readonly PrivateUsage[],
  people: readonly { id: string; name: string | null; email: string | null }[],
): PrivateArea[] => {
  const personOf = new Map(people.map((person) => [person.id, person]));
  return areas
    .map(({ userId, documents, bytes }) => ({
      userId,
      name: personOf.get(userId)?.name ?? undefined,
      email: personOf.get(userId)?.email ?? undefined,
      documents,
      bytes,
    }))
    .toSorted((one, other) => other.bytes - one.bytes);
};

/** `before` is the first text after every path that starts with `from`: "0" follows "/". */
const pathsUnder = (directory: string) => ({ from: `${directory}/`, before: `${directory}0` });

export const allPrivatePaths = pathsUnder("data/users");

export const privatePathsOf = (userId: string) => pathsUnder(`data/users/${typeId("usr", userId)}`);
