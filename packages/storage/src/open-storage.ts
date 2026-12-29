import type { Stores } from "@diorama-server/core/stores";
import { createPostgresChangeFeed } from "@diorama-server/storage-postgres/change-feed";
import { createPostgresContentStore } from "@diorama-server/storage-postgres/content-store";
import { createPostgresDataStore } from "@diorama-server/storage-postgres/data-store";
import { createDatabase, pingDatabase } from "@diorama-server/storage-postgres/database";
import { createPostgresStores } from "@diorama-server/storage-postgres/stores";
import { authorizeContent } from "@diorama-server/storage-sqlite/content-authorizer";
import { readNow } from "@diorama-server/storage-sqlite/database";
import { openSqliteFile } from "@diorama-server/storage-sqlite/sqlite-file";
import { createSqliteStores } from "@diorama-server/storage-sqlite/stores";

import type { DatabaseLocation } from "./database-location.ts";

type OpenStorage<OpenStores> = {
  stores: OpenStores;
  ping: () => Promise<void>;
  close: () => Promise<void>;
};

const openSqlite = (...args: Parameters<typeof openSqliteFile>): OpenStorage<Stores> => {
  const { db, queries, close } = openSqliteFile(...args);
  const ping = async () => {
    await readNow(db);
  };
  return { stores: createSqliteStores(db, { queries }), ping, close };
};

type ContentStores = Pick<Stores, "changes" | "content" | "data">;

export const openStorage = (location: DatabaseLocation): OpenStorage<Stores> => {
  if (location.type === "sqlite") return openSqlite(location.path);
  const db = createDatabase(location.url);
  return {
    stores: createPostgresStores(db),
    ping: async () => pingDatabase(db),
    close: async () => db.$client.end(),
  };
};

export const openContentStorage = (location: DatabaseLocation): OpenStorage<ContentStores> => {
  if (location.type === "sqlite")
    return openSqlite(location.path, { authorizer: authorizeContent });
  const db = createDatabase(location.url);
  return {
    stores: {
      changes: createPostgresChangeFeed(db),
      content: createPostgresContentStore(db),
      data: createPostgresDataStore(db),
    },
    ping: async () => pingDatabase(db),
    close: async () => db.$client.end(),
  };
};
