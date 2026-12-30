import type { DurableObjectLocationHint } from "@cloudflare/workers-types";
import type { ChangeTopic } from "@diorama-server/core/changes/change-feed";

import { ask, openSocket, type Target } from "./operations.ts";
import { objectOperations } from "./wire.ts";

export type ObjectNamespace = {
  getByName: (subjectId: string, options?: { locationHint?: DurableObjectLocationHint }) => Target;
};

export const createWatchedObjects = (
  namespace: ObjectNamespace,
  location?: DurableObjectLocationHint,
) => {
  const objectOf = (subjectId: string) =>
    namespace.getByName(subjectId, location && { locationHint: location });
  return {
    objectOf,
    changed: async (subjectId: string, topics: ChangeTopic[]) =>
      ask(objectOf(subjectId), objectOperations.changed, { topics }),
    openChanges: async (subjectId: string) => openSocket(objectOf(subjectId), "changes"),
  };
};

export type WatchedObjects = Pick<
  ReturnType<typeof createWatchedObjects>,
  "changed" | "openChanges"
>;
