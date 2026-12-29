import { useDurableObjectStorage } from "@diorama-server/storage-cloudflare/test-storage";
import { usePostgresStorage } from "@diorama-server/storage-postgres/test-storage";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { createS3FileStore } from "@diorama-server/storage-s3/file-store";
import { useSqliteFileStorage } from "@diorama-server/storage-sqlite/test-storage";
import { inject } from "vitest";

import { useR2FileStore } from "./r2-file-store.ts";

const useFreshPostgres = () => usePostgresStorage(useTestDatabase());

const storages = {
  postgres: useFreshPostgres,
  sqlite: useSqliteFileStorage,
  "durable-object": useDurableObjectStorage,
};

/** In the storage of the Vitest project that runs the test. */
export const useFreshStorage = () => storages[inject("storage")]();

const useS3FileStore = () => () =>
  createS3FileStore({
    endpoint: new URL(inject("s3Endpoint")),
    bucket: "diorama",
    region: "us-east-1",
    accessKeyId: "diorama-dev",
    secretAccessKey: "diorama-dev-secret",
  });

const fileStores = {
  postgres: useS3FileStore,
  sqlite: useS3FileStore,
  "durable-object": useR2FileStore,
};

export const useFileStore = () => fileStores[inject("storage")]();
