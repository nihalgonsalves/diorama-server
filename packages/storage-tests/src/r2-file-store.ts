import type { FileStore } from "@diorama-server/core/content/file-store";
import { startFileStoreWorker } from "@diorama-server/storage-cloudflare/test-file-worker";
import { useStarted } from "@diorama-server/storage-sqlite/test-storage";
import { z } from "zod";

const streamedPutSchema = z.object({ outcome: z.enum(["stored", "mismatch"]) });

const createClient = (workerUrl: URL): FileStore => ({
  inOrg: (orgId) => {
    const send = async (
      call: string,
      [dioramaId, sha256 = ""]: [string, string?],
      parameters: Record<string, string> = {},
      body?: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>,
    ) => {
      const url = new URL(`/${orgId}/${dioramaId}/${sha256}`, workerUrl);
      for (const [name, value] of Object.entries({ call, ...parameters })) {
        url.searchParams.set(name, value);
      }
      const response = await fetch(url, body && { method: "POST", body, duplex: "half" });
      if (response.status === 500) throw new Error(await response.text());
      return response;
    };
    return {
      put: async (dioramaId, sha256, content) => {
        await send("put", [dioramaId, sha256], {}, new Uint8Array(content));
      },
      putStream: async (dioramaId, sha256, body, size) => {
        const response = await send("putStream", [dioramaId, sha256], { size: String(size) }, body);
        return streamedPutSchema.parse(await response.json());
      },
      stream: async (dioramaId, sha256, range) => {
        const response = await send(
          "stream",
          [dioramaId, sha256],
          range && { firstByte: String(range.firstByte), lastByte: String(range.lastByte) },
        );
        return response.ok ? (response.body ?? undefined) : undefined;
      },
      copy: async (from, to, sha256) => {
        await send("copy", [from, sha256], { to });
      },
      delete: async (dioramaId, sha256) => {
        await send("delete", [dioramaId, sha256]);
      },
      deleteDiorama: async (dioramaId) => {
        await send("deleteDiorama", [dioramaId]);
      },
    };
  },
});

export const useR2FileStore = () =>
  useStarted(async (closing) => createClient(await startFileStoreWorker(closing)));
