import type { ByteRange, FileStore, OrgFileStore, StreamedPut } from "./file-store.ts";

export const clientUploadTimeout = Temporal.Duration.from({ minutes: 5 });

export type Bucket = {
  /** Replaces an existing object, but only with a body that has the `sha256` digest. */
  put: (
    key: string,
    sha256: string,
    body: Uint8Array | { stream: ReadableStream<Uint8Array>; size: number },
  ) => Promise<StreamedPut>;
  get: (key: string, range?: ByteRange) => Promise<ReadableStream<Uint8Array> | undefined>;
  copy: (fromKey: string, toKey: string, sha256: string) => Promise<void>;
  delete: (keys: string[]) => Promise<void>;
  list: (prefix: string, cursor?: string) => Promise<{ keys: string[]; nextCursor?: string }>;
};

export const createBucketFileStore = (bucket: Bucket): FileStore => {
  const inOrg = (orgId: string): OrgFileStore => {
    const prefixOf = (dioramaId: string) => `orgs/${orgId}/dioramas/${dioramaId}/`;
    const keyOf = (dioramaId: string, sha256: string) => `${prefixOf(dioramaId)}${sha256}`;
    return {
      put: async (dioramaId, sha256, content) => {
        const { outcome } = await bucket.put(keyOf(dioramaId, sha256), sha256, content);
        if (outcome === "mismatch") {
          throw new Error("Storage refused a file whose digest doesn't match");
        }
      },

      putStream: async (dioramaId, sha256, stream, size) =>
        bucket.put(keyOf(dioramaId, sha256), sha256, { stream, size }),

      stream: async (dioramaId, sha256, range) => bucket.get(keyOf(dioramaId, sha256), range),

      copy: async (fromDioramaId, toDioramaId, sha256) =>
        bucket.copy(keyOf(fromDioramaId, sha256), keyOf(toDioramaId, sha256), sha256),

      delete: async (dioramaId, sha256) => bucket.delete([keyOf(dioramaId, sha256)]),

      deleteDiorama: async (dioramaId) => {
        const prefix = prefixOf(dioramaId);
        let cursor: string | undefined;
        /* oxlint-disable no-await-in-loop -- each page needs the previous one's cursor */
        do {
          const { keys, nextCursor } = await bucket.list(prefix, cursor);
          await bucket.delete(keys.filter((key) => key.startsWith(prefix)));
          cursor = nextCursor;
        } while (cursor !== undefined);
        /* oxlint-enable no-await-in-loop */
      },
    };
  };

  return { inOrg };
};
