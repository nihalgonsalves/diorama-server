import type { FileStore, OrgFileStore } from "../content/file-store.ts";

import type { DioramaStore } from "./diorama-store.ts";
import { deletionLeaseDuration } from "./storage-reservations.ts";

/** Long enough for a request that stores files to add them to a draft or a version. */
const abandonedAfter = Temporal.Duration.from({ hours: 1 });
const batchSize = 20;

/** Leaves the diorama queued, so the cleanup deletes any file that a request stores later. */
export const deletePurgedFiles = async (
  { dioramas, files }: { dioramas: DioramaStore; files: OrgFileStore },
  dioramaId: string,
) => {
  await files.deleteDiorama(dioramaId);
  await dioramas.releaseStorage(dioramaId);
};

type Stores = { dioramas: DioramaStore; files: FileStore };

const errorsOf = (results: PromiseSettledResult<void>[]) =>
  results.flatMap((result): unknown[] => (result.status === "rejected" ? [result.reason] : []));

const deleteQueuedDioramas = async (stores: Stores): Promise<unknown[]> => {
  const { dioramas, files } = stores;
  const queued = await dioramas.takeFilesToDelete(abandonedAfter, batchSize);
  const deletions = await Promise.allSettled(
    queued.map(async ({ orgId, dioramaId }) => {
      await deletePurgedFiles({ dioramas, files: files.inOrg(orgId) }, dioramaId);
      await dioramas.dequeueFileDeletion(dioramaId);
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
    lease.files.map(async ({ orgId, dioramaId, sha256 }) =>
      files.inOrg(orgId).delete(dioramaId, sha256),
    ),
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
