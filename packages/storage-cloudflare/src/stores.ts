import type { D1Database, DurableObjectLocationHint } from "@cloudflare/workers-types";
import type { ChangeSource, ChangeTopic } from "@diorama-server/core/changes/change-feed";
import type { Stores } from "@diorama-server/core/stores";
import { announceChanges } from "@diorama-server/storage-sqlite/changes";
import { createD1Client } from "@diorama-server/storage-sqlite/d1";
import { createDatabase } from "@diorama-server/storage-sqlite/database";
import { createSqliteStores } from "@diorama-server/storage-sqlite/stores";

import { createSocketChangeFeed } from "./change-feed.ts";
import { createObjectDataStore } from "./data-store.ts";
import { createDioramaObjects } from "./diorama-objects.ts";
import { logger } from "./logger.ts";
import {
  createWatchedObjects,
  type ObjectNamespace,
  type WatchedObjects,
} from "./watched-objects.ts";

export type StorageBindings = {
  DB: Pick<D1Database, "prepare" | "batch">;
  DIORAMAS: ObjectNamespace;
  CHANGE_RELAYS: ObjectNamespace;
  DIORAMA_LOCATION?: DurableObjectLocationHint;
};

const attempts = 3;

const tellObject = async (objects: WatchedObjects, subjectId: string, sources: ChangeSource[]) => {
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

const tellObjects = async (objects: WatchedObjects, sources: ChangeSource[]) => {
  const bySubject = Map.groupBy(sources, ({ subjectId }) => subjectId);
  await Promise.all(
    Array.from(bySubject, async ([subjectId, ofSubject]) =>
      tellObject(objects, subjectId, ofSubject),
    ),
  );
};

export const createCloudflareStores = ({
  DB,
  DIORAMAS,
  CHANGE_RELAYS,
  DIORAMA_LOCATION,
}: StorageBindings): Stores => {
  const objects = createDioramaObjects(DIORAMAS, DIORAMA_LOCATION);
  const relays = createWatchedObjects(CHANGE_RELAYS, DIORAMA_LOCATION);
  const objectsByTopic: Record<ChangeTopic, WatchedObjects> = {
    data: objects,
    comments: objects,
    versions: objects,
    access: objects,
    proposals: objects,
    "org-library": relays,
    "person-library": relays,
    account: relays,
  };
  const db = announceChanges(createDatabase(createD1Client(DB)), async (sources) => {
    const byObjects = Map.groupBy(sources, ({ topic }) => objectsByTopic[topic]);
    await Promise.all(Array.from(byObjects, async ([told, ofThem]) => tellObjects(told, ofThem)));
  });
  const stores = createSqliteStores(db);
  return {
    ...stores,
    data: createObjectDataStore(db, objects),
    changes: createSocketChangeFeed(async ({ subjectId, topic }) =>
      objectsByTopic[topic].openChanges(subjectId),
    ),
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
