import { Header, Pax } from "tar/core";

import { byPath } from "../dioramas/diorama-paths.ts";
import type { VersionFile } from "../dioramas/diorama-store.ts";

import { type DioramaLocation, type FileStore, streamStored } from "./file-store.ts";

const blockSize = 512;
const endOfArchiveBytes = 2 * blockSize;

/** Changes when the bytes written for the same version change, so caches cannot keep old bytes. */
export const archiveFormat = "tar-v1";

const paddingFor = (size: number) => new Uint8Array(-size & (blockSize - 1));

/** A PAX header only where the path doesn't fit ustar's fields. */
const headerBlocks = (file: VersionFile, mtime: Date) => {
  const header = new Header({
    path: file.path,
    type: "File",
    mode: 0o644,
    uid: 0,
    gid: 0,
    size: file.size,
    mtime,
  });
  header.encode();
  if (!header.block) throw new Error(`Encoding the tar header of ${file.sha256} wrote no block`);
  return header.needPax ? [new Pax({ path: file.path }).encode(), header.block] : [header.block];
};

type OpenFile = (file: VersionFile) => Promise<ReadableStream<Uint8Array>>;

/** The number of files opened before the archive reaches them. Latency from object storage then overlaps. */
const openAhead = 4;

/**
 * An uncompressed tar archive of a version's files. The bytes are the same each time, so the
 * length is known before the code reads any file.
 */
export const versionArchive = (files: readonly VersionFile[], createdAt: Temporal.Instant) => {
  const mtime = new Date(createdAt.epochMilliseconds);
  const entries = byPath(files).map((file) => ({
    file,
    headers: headerBlocks(file, mtime),
    padding: paddingFor(file.size),
  }));
  const size =
    entries.reduce(
      (sum, { file, headers, padding }) =>
        sum +
        headers.reduce((total, block) => total + block.byteLength, 0) +
        file.size +
        padding.byteLength,
      0,
    ) + endOfArchiveBytes;

  /** Errors if the stored length of a file differs from the length in its header. */
  const stream = (openFile: OpenFile) => {
    const opened: Promise<ReadableStream<Uint8Array>>[] = [];
    const openThrough = (last: number) => {
      for (const { file } of entries.slice(opened.length, last + 1)) {
        const body = openFile(file);
        // Awaited in turn. Until then, a failure must not count as unhandled.
        body.catch(() => undefined);
        opened.push(body);
      }
    };

    const chunks = async function* () {
      try {
        for (const [index, { file, headers, padding }] of entries.entries()) {
          openThrough(index + openAhead);
          const body = opened[index];
          if (!body) throw new Error(`${file.sha256} wasn't opened`);
          yield* headers;
          let written = 0;
          // oxlint-disable-next-line no-await-in-loop -- files are written in order
          for await (const chunk of await body) {
            written += chunk.byteLength;
            if (written > file.size)
              throw new Error(`${file.sha256} is longer than ${file.size} bytes`);
            yield chunk;
          }
          if (written !== file.size) {
            throw new Error(`${file.sha256} is shorter than ${file.size} bytes`);
          }
          if (padding.byteLength > 0) yield padding;
        }
        yield new Uint8Array(endOfArchiveBytes);
      } finally {
        for (const body of opened) {
          body.then(async (unread) => unread.cancel()).catch(() => undefined);
        }
      }
    };

    return ReadableStream.from(chunks());
  };

  return { size, stream };
};

export const storedVersionArchive = (
  store: FileStore,
  location: DioramaLocation,
  files: readonly VersionFile[],
  createdAt: Temporal.Instant,
) => {
  const archive = versionArchive(files, createdAt);
  return {
    size: archive.size,
    openBody: async () =>
      archive.stream(async (file) => streamStored(store, location, file.sha256)),
  };
};
