import type { ByteRange, DioramaLocation, FileStore, StreamedPut } from "./file-store.ts";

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

const prefixOf = ({ orgId, dioramaId }: DioramaLocation) => `orgs/${orgId}/dioramas/${dioramaId}/`;
const keyOf = (location: DioramaLocation, sha256: string) => `${prefixOf(location)}${sha256}`;

export const createBucketFileStore = (bucket: Bucket): FileStore => ({
  put: async (location, sha256, content) => {
    const { outcome } = await bucket.put(keyOf(location, sha256), sha256, content);
    if (outcome === "mismatch") {
      throw new Error("Storage refused a file whose digest doesn't match");
    }
  },

  putStream: async (location, sha256, stream, size) =>
    bucket.put(keyOf(location, sha256), sha256, { stream, size }),

  stream: async (location, sha256, range) => bucket.get(keyOf(location, sha256), range),

  copy: async (from, to, sha256) => bucket.copy(keyOf(from, sha256), keyOf(to, sha256), sha256),

  delete: async (location, sha256) => bucket.delete([keyOf(location, sha256)]),

  deleteDiorama: async (location) => {
    const prefix = prefixOf(location);
    let cursor: string | undefined;
    /* oxlint-disable no-await-in-loop -- each page needs the previous one's cursor */
    do {
      const { keys, nextCursor } = await bucket.list(prefix, cursor);
      await bucket.delete(keys.filter((key) => key.startsWith(prefix)));
      cursor = nextCursor;
    } while (cursor !== undefined);
    /* oxlint-enable no-await-in-loop */
  },
});
