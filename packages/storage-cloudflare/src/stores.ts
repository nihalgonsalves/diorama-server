import type { D1Database, DurableObjectLocationHint } from "@cloudflare/workers-types";
import type { ChangeSource } from "@diorama-server/core/changes/change-feed";
import type { Stores } from "@diorama-server/core/stores";
import { announceChanges } from "@diorama-server/storage-sqlite/changes";
import { createD1Client } from "@diorama-server/storage-sqlite/d1";
import { createDatabase } from "@diorama-server/storage-sqlite/database";
import { createSqliteStores } from "@diorama-server/storage-sqlite/stores";

import { createSocketChangeFeed } from "./change-feed.ts";
import { createObjectDataStore } from "./data-store.ts";
import {
  createDioramaObjects,
  type DioramaNamespace,
  type DioramaObjects,
} from "./diorama-objects.ts";
import { logger } from "./logger.ts";

export type StorageBindings = {
  DB: D1Database;
  DIORAMAS: DioramaNamespace;
  DIORAMA_LOCATION?: DurableObjectLocationHint;
};

const attempts = 3;

const tellObject = async (objects: DioramaObjects, subjectId: string, sources: ChangeSource[]) => {
  const topics = sources.map(({ topic }) => topic);
  for (let attempt = 1; ; attempt += 1) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- each attempt follows the last
      await objects.changed(subjectId, topics);
      return;
    } catch (error) {
      if (attempt < attempts) continue;
      // The change is committed, so its caller must not hear of a failure.
      logger.error("Telling an object of a change failed", { subjectId, topics, error });
      return;
    }
  }
};

export const createCloudflareStores = ({
  DB,
  DIORAMAS,
  DIORAMA_LOCATION,
}: StorageBindings): Stores => {
  const objects = createDioramaObjects(DIORAMAS, DIORAMA_LOCATION);
  const db = announceChanges(createDatabase(createD1Client(DB)), async (sources) => {
    const bySubject = Map.groupBy(sources, ({ subjectId }) => subjectId);
    await Promise.all(
      Array.from(bySubject, async ([subjectId, ofSubject]) =>
        tellObject(objects, subjectId, ofSubject),
      ),
    );
  });
  const stores = createSqliteStores(db);
  return {
    ...stores,
    data: createObjectDataStore(db, objects),
    changes: createSocketChangeFeed(objects.openChanges),
    dioramas: {
      ...stores.dioramas,
      // Part of the queued deletion, which runs again if this fails.
      releaseStorage: async (dioramaId) => {
        await objects.purge(dioramaId);
        await stores.dioramas.releaseStorage(dioramaId);
      },
    },
  };
};
