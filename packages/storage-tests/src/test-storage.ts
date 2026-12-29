import { usePostgresStorage } from "@diorama-server/storage-postgres/test-storage";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { createS3FileStore } from "@diorama-server/storage-s3/file-store";
import { useD1Storage, useSqliteFileStorage } from "@diorama-server/storage-sqlite/test-storage";
import { inject } from "vitest";

const useFreshPostgres = () => usePostgresStorage(useTestDatabase());

const storages = {
  postgres: useFreshPostgres,
  sqlite: useSqliteFileStorage,
  d1: useD1Storage,
};

/** In the storage of the Vitest project that runs the test. */
export const useFreshStorage = () => storages[inject("storage")]();

export const useFileStore = () => () =>
  createS3FileStore({
    endpoint: new URL(inject("s3Endpoint")),
    bucket: "diorama",
    region: "us-east-1",
    accessKeyId: "diorama-dev",
    secretAccessKey: "diorama-dev-secret",
  });
