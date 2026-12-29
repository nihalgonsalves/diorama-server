import { mapConcurrently } from "@diorama-server/core/concurrency";
import type { DioramaLocation, FileStore } from "@diorama-server/core/content/file-store";
import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { beforeAll, describe, expect, it } from "vitest";

import { useFileStore } from "./test-storage.ts";

const fileStore = useFileStore();
let store: FileStore;
beforeAll(() => {
  store = fileStore();
});

const newLocation = (): DioramaLocation => ({
  orgId: crypto.randomUUID(),
  dioramaId: crypto.randomUUID(),
});

const bytes = (text: string) => new TextEncoder().encode(text);

const streamOf = (...chunks: Uint8Array[]) => ReadableStream.from(chunks);

const read = async (stream: ReadableStream<Uint8Array> | undefined) =>
  stream && new Uint8Array(await new Response(stream).arrayBuffer());

const put = async (location: DioramaLocation, text: string) => {
  const content = bytes(text);
  const sha256 = await sha256Hex(content);
  await store.put(location, sha256, content);
  return sha256;
};

describe("the file store", () => {
  it("stores each object once per diorama, and deletes only that diorama's", async () => {
    const [kept, deleted] = [newLocation(), newLocation()];
    const same = await put(kept, "same");
    await put(deleted, "same");
    const other = await put(deleted, "other");
    await put(deleted, "same");

    await expect(read(await store.stream(deleted, same))).resolves.toStrictEqual(bytes("same"));
    await store.deleteDiorama(deleted);

    await expect(read(await store.stream(deleted, same))).resolves.toBeUndefined();
    await expect(read(await store.stream(deleted, other))).resolves.toBeUndefined();
    await expect(read(await store.stream(kept, same))).resolves.toStrictEqual(bytes("same"));
  });

  it("deletes a diorama with more files than one page of the listing", async () => {
    const location = newLocation();
    const sha256s = await mapConcurrently(
      Array.from({ length: 1001 }, (_, index) => `file ${index}`),
      50,
      async (text) => put(location, text),
    );
    await store.deleteDiorama(location);
    const left = await mapConcurrently(sha256s, 50, async (sha256) =>
      store.stream(location, sha256),
    );
    expect(left.filter((stream) => stream !== undefined)).toStrictEqual([]);
  });

  it("refuses content that doesn't match its digest", async () => {
    const location = newLocation();
    const sha256 = await sha256Hex(bytes("expected"));
    await expect(store.put(location, sha256, bytes("other"))).rejects.toThrow("digest");
    await expect(read(await store.stream(location, sha256))).resolves.toBeUndefined();
  });

  it("deletes one object, and doesn't mind that it's gone", async () => {
    const location = newLocation();
    const deleted = await put(location, "deleted");
    const kept = await put(location, "kept");
    await store.delete(location, deleted);
    await store.delete(location, deleted);
    await expect(read(await store.stream(location, deleted))).resolves.toBeUndefined();
    await expect(read(await store.stream(location, kept))).resolves.toStrictEqual(bytes("kept"));
  });

  it("keeps each org's files apart, even for the same diorama id", async () => {
    const location = newLocation();
    const other = { ...location, orgId: crypto.randomUUID() };
    const sha256 = await put(location, "ours");
    await expect(read(await store.stream(other, sha256))).resolves.toBeUndefined();
    await store.deleteDiorama(other);
    await expect(read(await store.stream(location, sha256))).resolves.toStrictEqual(bytes("ours"));
  });

  it("copies an object to a diorama in another org", async () => {
    const [from, to] = [newLocation(), newLocation()];
    const sha256 = await put(from, "copied");
    await store.copy(from, to, sha256);
    await expect(read(await store.stream(to, sha256))).resolves.toStrictEqual(bytes("copied"));
  });

  it("streams an object, refusing a body that doesn't match its digest", async () => {
    const location = newLocation();
    const content = bytes("streamed");
    const sha256 = await sha256Hex(content);

    await expect(
      store.putStream(location, sha256, streamOf(bytes("other!!!")), content.byteLength),
    ).resolves.toStrictEqual({ outcome: "mismatch" });
    await expect(read(await store.stream(location, sha256))).resolves.toBeUndefined();

    await expect(
      store.putStream(location, sha256, streamOf(content.subarray(0, 3), content.subarray(3)), 8),
    ).resolves.toStrictEqual({ outcome: "stored" });
    await expect(read(await store.stream(location, sha256))).resolves.toStrictEqual(content);
    await expect(
      store.putStream(location, sha256, streamOf(content), content.byteLength),
    ).resolves.toStrictEqual({ outcome: "stored" });
    for (const stale of [bytes("STREAMED"), bytes("longer body")]) {
      await expect(
        store.putStream(location, sha256, streamOf(stale), stale.byteLength),
      ).resolves.toStrictEqual({ outcome: "mismatch" });
    }
    await expect(read(await store.stream(location, sha256))).resolves.toStrictEqual(content);
  });

  it("stores nothing if a streamed body is shorter or longer than its size", async () => {
    const location = newLocation();
    const content = bytes("streamed");
    const sha256 = await sha256Hex(content);
    for (const size of [content.byteLength - 1, content.byteLength + 1]) {
      await expect(
        store.putStream(location, sha256, streamOf(content), size),
      ).rejects.toBeInstanceOf(Error);
    }
    await expect(read(await store.stream(location, sha256))).resolves.toBeUndefined();
  });

  it("streams part of an object", async () => {
    const location = newLocation();
    const sha256 = await put(location, "0123456789");
    await expect(
      read(await store.stream(location, sha256, { firstByte: 2, lastByte: 5 })),
    ).resolves.toStrictEqual(bytes("2345"));
    await expect(
      store.stream(location, "0".repeat(64), { firstByte: 0, lastByte: 1 }),
    ).resolves.toBeUndefined();
  });
});
