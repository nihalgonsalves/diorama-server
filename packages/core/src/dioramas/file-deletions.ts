import type { DioramaLocation, FileStore } from "../content/file-store.ts";

import type { DioramaStore } from "./diorama-store.ts";
import { deletionLeaseDuration } from "./storage-reservations.ts";

/** Long enough for a request that stores files to add them to a draft or a version. */
const abandonedAfter = Temporal.Duration.from({ hours: 1 });
const batchSize = 20;

type Stores = { dioramas: DioramaStore; files: FileStore };

/** Leaves the diorama queued, so the cleanup deletes any file that a request stores later. */
export const deletePurgedFiles = async ({ dioramas, files }: Stores, location: DioramaLocation) => {
  await files.deleteDiorama(location);
  await dioramas.releaseStorage(location.dioramaId);
};

const errorsOf = (results: PromiseSettledResult<void>[]) =>
  results.flatMap((result): unknown[] => (result.status === "rejected" ? [result.reason] : []));

const deleteQueuedDioramas = async (stores: Stores): Promise<unknown[]> => {
  const { dioramas } = stores;
  const queued = await dioramas.takeFilesToDelete(abandonedAfter, batchSize);
  const deletions = await Promise.allSettled(
    queued.map(async (location) => {
      await deletePurgedFiles(stores, location);
      await dioramas.dequeueFileDeletion(location.dioramaId);
    }),
  );
  const errors = errorsOf(deletions);
  return queued.length < batchSize ? errors : [...errors, ...(await deleteQueuedDioramas(stores))];
};

const deleteUnpublishedInBatches = async (stores: Stores): Promise<unknown[]> => {
  const { dioramas, files } = stores;
  const { checked, lease } = await dioramas.leaseUnusedFiles(
    abandonedAfter,
    deletionLeaseDuration,
    batchSize,
  );
  const deletions = await Promise.allSettled(
    lease.files.map(async (file) => files.delete(file, file.sha256)),
  );
  if (lease.files.length > 0) {
    const deleted = lease.files.filter((_, index) => deletions[index]?.status === "fulfilled");
    await dioramas.endDeletionLease(lease, deleted);
  }
  const errors = errorsOf(deletions);
  return checked < batchSize ? errors : [...errors, ...(await deleteUnpublishedInBatches(stores))];
};

export const deleteAbandonedFiles = async (stores: Stores): Promise<unknown[]> =>
  (await Promise.all([deleteQueuedDioramas(stores), deleteUnpublishedInBatches(stores)])).flat();
