import { queryLimits } from "@diorama-server/core/data/data-quotas";
import type { DataStore } from "@diorama-server/core/data/data-store";
import {
  displayNamesOf,
  namePrivateAreas,
  withAuthorNames,
} from "@diorama-server/storage-sqlite/author-names";
import type { Database } from "@diorama-server/storage-sqlite/database";

import type { DioramaObjects } from "./diorama-objects.ts";

export const createObjectDataStore = (db: Database, objects: DioramaObjects): DataStore => ({
  readerName: async ({ principal: { id } }) => (await displayNamesOf(db, [id])).get(id) ?? null,

  get: async ({ dioramaId, principal }, path) => {
    const read = await objects.get(dioramaId, { principal, path });
    if (read.outcome !== "read") return read;
    const [document] = await withAuthorNames(db, read.document ? [read.document] : []);
    return { ...read, document: document ?? null };
  },

  query: async (
    { dioramaId, principal },
    query,
    { maxBytes = queryLimits.maxBytes, signal } = {},
  ) => {
    const request = { principal, query, maxBytes };
    const read = await objects.query(dioramaId, request, signal);
    return read.outcome === "read"
      ? { ...read, documents: await withAuthorNames(db, read.documents) }
      : read;
  },

  write: async ({ dioramaId, principal }, batch) => objects.write(dioramaId, { principal, batch }),

  listPrivateAreas: async ({ dioramaId, diorama, principal }) => {
    const { areas } = await objects.listPrivateAreas(dioramaId, { principal });
    return namePrivateAreas(db, diorama, areas);
  },

  clearPrivateArea: async ({ dioramaId, principal }, userId) =>
    objects.clearPrivateArea(dioramaId, { principal, userId }),

  erasePrivateAreaForAccountDeletion: async (dioramaId, userId) => {
    await objects.erasePrivateArea(dioramaId, { userId });
  },
});
