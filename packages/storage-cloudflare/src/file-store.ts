import type { R2Bucket } from "@cloudflare/workers-types";
import {
  type Bucket,
  createBucketFileStore,
  clientUploadTimeout,
} from "@diorama-server/core/content/bucket-file-store";
import { fileDeletionTimeout, type FileStore } from "@diorama-server/core/content/file-store";

export type FileBindings = { FILES: R2Bucket };

/** R2 gives its error codes only at the end of the message. */
const isDigestMismatch = (error: unknown) =>
  error instanceof Error && error.message.endsWith("(10037)");

const requestTimeout = Temporal.Duration.from({ seconds: 30 });

/** Bindings can't cancel a request, so one that times out can still take effect. */
const answered = async <T>(request: Promise<T>, timeout = requestTimeout) => {
  const { promise: timedOut, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    reject(new DOMException("R2 request timed out", "TimeoutError"));
  }, timeout.total("milliseconds"));
  try {
    return await Promise.race([request, timedOut]);
  } finally {
    clearTimeout(timer);
  }
};

const createR2Bucket = (bucket: R2Bucket): Bucket => {
  const putStream = async (
    key: string,
    sha256: string,
    { stream, size }: { stream: ReadableStream<Uint8Array>; size: number },
  ) => {
    // R2 takes only streams of a known length.
    const sized = new FixedLengthStream(size);
    const refused = new AbortController();
    const timeout = AbortSignal.timeout(clientUploadTimeout.total("milliseconds"));
    const [stored] = await Promise.allSettled([
      bucket.put(key, sized.readable, { sha256 }).catch((error: unknown) => {
        refused.abort();
        throw error;
      }),
      stream.pipeTo(sized.writable, { signal: AbortSignal.any([refused.signal, timeout]) }),
    ]);
    if (stored.status === "rejected") throw stored.reason;
  };

  return {
    put: async (key, sha256, body) => {
      try {
        if (body instanceof Uint8Array) await answered(bucket.put(key, body, { sha256 }));
        else await putStream(key, sha256, body);
        return { outcome: "stored" };
      } catch (error) {
        if (isDigestMismatch(error)) return { outcome: "mismatch" };
        throw error;
      }
    },

    get: async (key, range) => {
      const object = await answered(
        bucket.get(
          key,
          range && {
            range: { offset: range.firstByte, length: range.lastByte - range.firstByte + 1 },
          },
        ),
      );
      return object?.body;
    },

    // Bindings can't copy inside R2.
    copy: async (fromKey, toKey, sha256) => {
      const source = await answered(bucket.get(fromKey));
      if (!source) throw new Error(`R2 copy failed: ${fromKey} doesn't exist`);
      await answered(bucket.put(toKey, source.body, { sha256 }));
    },

    delete: async (keys) => {
      if (keys.length > 0) await answered(bucket.delete(keys), fileDeletionTimeout);
    },

    list: async (prefix, cursor) => {
      const page = await answered(bucket.list({ prefix, ...(cursor !== undefined && { cursor }) }));
      return {
        keys: page.objects.map(({ key }) => key),
        ...(page.truncated && { nextCursor: page.cursor }),
      };
    },
  };
};

export const createR2FileStore = ({ FILES }: FileBindings): FileStore =>
  createBucketFileStore(createR2Bucket(FILES));
