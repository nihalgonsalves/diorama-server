import { mapConcurrently } from "@diorama-server/core/concurrency";
import type { OrgFileStore } from "@diorama-server/core/content/file-store";
import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { beforeAll, describe, expect, it } from "vitest";

import { useFileStore } from "./test-storage.ts";

const fileStore = useFileStore();
let store: OrgFileStore;
beforeAll(() => {
  store = fileStore().inOrg(crypto.randomUUID());
});

const bytes = (text: string) => new TextEncoder().encode(text);

const streamOf = (...chunks: Uint8Array[]) => ReadableStream.from(chunks);

const read = async (stream: ReadableStream<Uint8Array> | undefined) =>
  stream && new Uint8Array(await new Response(stream).arrayBuffer());

const put = async (target: OrgFileStore, dioramaId: string, text: string) => {
  const content = bytes(text);
  const sha256 = await sha256Hex(content);
  await target.put(dioramaId, sha256, content);
  return sha256;
};

describe("the file store", () => {
  it("stores each object once per diorama, and deletes only that diorama's", async () => {
    const [kept, deleted] = [crypto.randomUUID(), crypto.randomUUID()];
    const same = await put(store, kept, "same");
    await put(store, deleted, "same");
    const other = await put(store, deleted, "other");
    await put(store, deleted, "same");

    await expect(read(await store.stream(deleted, same))).resolves.toStrictEqual(bytes("same"));
    await store.deleteDiorama(deleted);

    await expect(read(await store.stream(deleted, same))).resolves.toBeUndefined();
    await expect(read(await store.stream(deleted, other))).resolves.toBeUndefined();
    await expect(read(await store.stream(kept, same))).resolves.toStrictEqual(bytes("same"));
  });

  it("deletes a diorama with more files than one page of the listing", async () => {
    const dioramaId = crypto.randomUUID();
    const sha256s = await mapConcurrently(
      Array.from({ length: 1001 }, (_, index) => `file ${index}`),
      50,
      async (text) => put(store, dioramaId, text),
    );
    await store.deleteDiorama(dioramaId);
    const left = await mapConcurrently(sha256s, 50, async (sha256) =>
      store.stream(dioramaId, sha256),
    );
    expect(left.filter((stream) => stream !== undefined)).toStrictEqual([]);
  });

  it("refuses content that doesn't match its digest", async () => {
    const dioramaId = crypto.randomUUID();
    const sha256 = await sha256Hex(bytes("expected"));
    await expect(store.put(dioramaId, sha256, bytes("other"))).rejects.toThrow("digest");
    await expect(read(await store.stream(dioramaId, sha256))).resolves.toBeUndefined();
  });

  it("deletes one object, and doesn't mind that it's gone", async () => {
    const dioramaId = crypto.randomUUID();
    const deleted = await put(store, dioramaId, "deleted");
    const kept = await put(store, dioramaId, "kept");
    await store.delete(dioramaId, deleted);
    await store.delete(dioramaId, deleted);
    await expect(read(await store.stream(dioramaId, deleted))).resolves.toBeUndefined();
    await expect(read(await store.stream(dioramaId, kept))).resolves.toStrictEqual(bytes("kept"));
  });

  it("keeps each org's files apart, even for the same diorama id", async () => {
    const dioramaId = crypto.randomUUID();
    const other = fileStore().inOrg(crypto.randomUUID());
    const sha256 = await put(store, dioramaId, "ours");
    await expect(read(await other.stream(dioramaId, sha256))).resolves.toBeUndefined();
    await other.deleteDiorama(dioramaId);
    await expect(read(await store.stream(dioramaId, sha256))).resolves.toStrictEqual(bytes("ours"));
  });

  it("copies an object to another diorama", async () => {
    const [from, to] = [crypto.randomUUID(), crypto.randomUUID()];
    const sha256 = await put(store, from, "copied");
    await store.copy(from, to, sha256);
    await expect(read(await store.stream(to, sha256))).resolves.toStrictEqual(bytes("copied"));
  });

  it("streams an object, refusing a body that doesn't match its digest", async () => {
    const dioramaId = crypto.randomUUID();
    const content = bytes("streamed");
    const sha256 = await sha256Hex(content);

    await expect(
      store.putStream(dioramaId, sha256, streamOf(bytes("other!!!")), content.byteLength),
    ).resolves.toStrictEqual({ outcome: "mismatch" });
    await expect(read(await store.stream(dioramaId, sha256))).resolves.toBeUndefined();

    await expect(
      store.putStream(dioramaId, sha256, streamOf(content.subarray(0, 3), content.subarray(3)), 8),
    ).resolves.toStrictEqual({ outcome: "stored" });
    await expect(read(await store.stream(dioramaId, sha256))).resolves.toStrictEqual(content);
    await expect(
      store.putStream(dioramaId, sha256, streamOf(content), content.byteLength),
    ).resolves.toStrictEqual({ outcome: "stored" });
    for (const stale of [bytes("STREAMED"), bytes("longer body")]) {
      await expect(
        store.putStream(dioramaId, sha256, streamOf(stale), stale.byteLength),
      ).resolves.toStrictEqual({ outcome: "mismatch" });
    }
    await expect(read(await store.stream(dioramaId, sha256))).resolves.toStrictEqual(content);
  });

  it("stores nothing if a streamed body is shorter or longer than its size", async () => {
    const dioramaId = crypto.randomUUID();
    const content = bytes("streamed");
    const sha256 = await sha256Hex(content);
    for (const size of [content.byteLength - 1, content.byteLength + 1]) {
      await expect(
        store.putStream(dioramaId, sha256, streamOf(content), size),
      ).rejects.toBeInstanceOf(Error);
    }
    await expect(read(await store.stream(dioramaId, sha256))).resolves.toBeUndefined();
  });

  it("streams part of an object", async () => {
    const dioramaId = crypto.randomUUID();
    const sha256 = await put(store, dioramaId, "0123456789");
    await expect(
      read(await store.stream(dioramaId, sha256, { firstByte: 2, lastByte: 5 })),
    ).resolves.toStrictEqual(bytes("2345"));
    await expect(
      store.stream(dioramaId, "0".repeat(64), { firstByte: 0, lastByte: 1 }),
    ).resolves.toBeUndefined();
  });
});
