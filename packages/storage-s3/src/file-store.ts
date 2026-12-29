import { mapConcurrently } from "@diorama-server/core/concurrency";
import {
  type Bucket,
  createBucketFileStore,
  clientUploadTimeout,
} from "@diorama-server/core/content/bucket-file-store";
import { fileDeletionTimeout, type FileStore } from "@diorama-server/core/content/file-store";
import { AwsClient } from "aws4fetch";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";

import type { S3Config } from "./config.ts";

const headersTimeout = Temporal.Duration.from({ seconds: 30 });

const xmlParser = new XMLParser({
  parseTagValue: false,
  isArray: (tagName) => tagName === "Contents",
});

const listObjectsResultSchema = z.object({
  ListBucketResult: z.object({
    Contents: z.array(z.object({ Key: z.string() })).default([]),
    IsTruncated: z.enum(["true", "false"]),
    NextContinuationToken: z.string().optional(),
  }),
});

const deleteConcurrency = 8;

const failure = async (action: string, response: Response) =>
  new Error(`S3 ${action} failed with ${response.status}: ${await response.text()}`);

const createS3Bucket = (config: S3Config): Bucket => {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: config.region,
  });

  const endpoint = config.endpoint.href.replace(/\/?$/, "/");
  const bucketUrl = new URL(config.bucket, endpoint);
  const objectUrl = (key: string) => new URL(`${config.bucket}/${key}`, endpoint);

  /** The timeout ends once headers arrive: a streamed body is read at the client's pace. */
  const send = async (url: URL, init: RequestInit = {}, timeout = headersTimeout) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException("S3 request timed out", "TimeoutError"));
    }, timeout.total("milliseconds"));
    try {
      return await client.fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  const deleteObject = async (key: string) => {
    const response = await send(objectUrl(key), { method: "DELETE" }, fileDeletionTimeout);
    if (!response.ok && response.status !== 404) throw await failure("delete", response);
    await response.body?.cancel();
  };

  return {
    // Unconditional: S3 checks the body against the digest, so overwriting an object can't
    // change its content, and a stale digest is refused rather than matched by an existing object.
    put: async (key, sha256, body) => {
      const isBuffered = body instanceof Uint8Array;
      const response = await send(
        objectUrl(key),
        {
          method: "PUT",
          headers: {
            "content-length": String(isBuffered ? body.byteLength : body.size),
            "x-amz-checksum-sha256": Uint8Array.fromHex(sha256).toBase64(),
          },
          body: isBuffered ? body : body.stream,
        },
        // S3 answers only once it has read the body.
        isBuffered ? headersTimeout : clientUploadTimeout,
      );
      if (response.ok) {
        await response.body?.cancel();
        return { outcome: "stored" };
      }
      if (response.status !== 400) throw await failure("put", response);
      const text = await response.text();
      if (/BadDigest|ChecksumMismatch/i.test(text)) return { outcome: "mismatch" };
      throw new Error(`S3 put failed with 400: ${text}`);
    },

    get: async (key, range) => {
      const response = await send(
        objectUrl(key),
        range && { headers: { range: `bytes=${range.firstByte}-${range.lastByte}` } },
      );
      if (response.status === 404) return undefined;
      const expectedStatus = range ? 206 : 200;
      if (response.status !== expectedStatus || !response.body) {
        throw await failure("get", response);
      }
      return response.body;
    },

    copy: async (fromKey, toKey) => {
      const response = await send(objectUrl(toKey), {
        method: "PUT",
        headers: { "x-amz-copy-source": encodeURI(`/${config.bucket}/${fromKey}`) },
      });
      if (!response.ok) throw await failure("copy", response);
      await response.body?.cancel();
    },

    delete: async (keys) => {
      await mapConcurrently(keys, deleteConcurrency, deleteObject);
    },

    list: async (prefix, cursor) => {
      const listUrl = new URL(bucketUrl);
      listUrl.searchParams.set("list-type", "2");
      listUrl.searchParams.set("prefix", prefix);
      if (cursor !== undefined) listUrl.searchParams.set("continuation-token", cursor);
      const response = await send(listUrl);
      if (!response.ok) throw await failure("list", response);
      const { ListBucketResult: page } = listObjectsResultSchema.parse(
        xmlParser.parse(await response.text()),
      );
      const nextCursor = page.IsTruncated === "true" ? page.NextContinuationToken : undefined;
      return {
        keys: page.Contents.map(({ Key }) => Key),
        ...(nextCursor !== undefined && { nextCursor }),
      };
    },
  };
};

export const createS3FileStore = (config: S3Config): FileStore =>
  createBucketFileStore(createS3Bucket(config));
