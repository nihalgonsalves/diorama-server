import type { DurableObjectLocationHint } from "@cloudflare/workers-types";

import { ask } from "./operations.ts";
import { createWatchedObjects, type ObjectNamespace } from "./watched-objects.ts";
import { objectOperations } from "./wire.ts";

type Operations = typeof objectOperations;
type RequestTo<Name extends keyof Operations> = Parameters<
  Operations[Name]["request"]["encode"]
>[0];

export const createDioramaObjects = (
  dioramas: ObjectNamespace,
  location?: DurableObjectLocationHint,
) => {
  const { objectOf, changed, openChanges } = createWatchedObjects(dioramas, location);
  const { get, query, write, listPrivateAreas, clearPrivateArea, erasePrivateArea, purge } =
    objectOperations;
  return {
    get: async (dioramaId: string, request: RequestTo<"get">) =>
      ask(objectOf(dioramaId), get, request),
    query: async (dioramaId: string, request: RequestTo<"query">, signal?: AbortSignal) =>
      ask(objectOf(dioramaId), query, request, signal),
    write: async (dioramaId: string, request: RequestTo<"write">) =>
      ask(objectOf(dioramaId), write, request),
    listPrivateAreas: async (dioramaId: string, request: RequestTo<"listPrivateAreas">) =>
      ask(objectOf(dioramaId), listPrivateAreas, request),
    clearPrivateArea: async (dioramaId: string, request: RequestTo<"clearPrivateArea">) =>
      ask(objectOf(dioramaId), clearPrivateArea, request),
    erasePrivateArea: async (dioramaId: string, request: RequestTo<"erasePrivateArea">) =>
      ask(objectOf(dioramaId), erasePrivateArea, request),
    changed,
    openChanges,
    purge: async (dioramaId: string) => ask(objectOf(dioramaId), purge, null),
  };
};

export type DioramaObjects = ReturnType<typeof createDioramaObjects>;
