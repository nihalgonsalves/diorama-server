import type { DurableObjectLocationHint } from "@cloudflare/workers-types";
import type { ChangeTopic } from "@diorama-server/core/changes/change-feed";

import { ask, openSocket, type Target } from "./operations.ts";
import { objectOperations } from "./wire.ts";

export type DioramaNamespace = {
  getByName: (dioramaId: string, options?: { locationHint?: DurableObjectLocationHint }) => Target;
};

type Operations = typeof objectOperations;
type RequestTo<Name extends keyof Operations> = Parameters<
  Operations[Name]["request"]["encode"]
>[0];

export const createDioramaObjects = (
  dioramas: DioramaNamespace,
  location?: DurableObjectLocationHint,
) => {
  const objectOf = (dioramaId: string) =>
    dioramas.getByName(dioramaId, location && { locationHint: location });
  const {
    get,
    query,
    write,
    listPrivateAreas,
    clearPrivateArea,
    erasePrivateArea,
    changed,
    purge,
  } = objectOperations;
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
    changed: async (dioramaId: string, topics: ChangeTopic[]) =>
      ask(objectOf(dioramaId), changed, { topics }),
    purge: async (dioramaId: string) => ask(objectOf(dioramaId), purge, null),
    openChanges: async (dioramaId: string) => openSocket(objectOf(dioramaId), "changes"),
  };
};

export type DioramaObjects = ReturnType<typeof createDioramaObjects>;
