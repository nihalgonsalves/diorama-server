import { type EntryData, type ParseEvent, Parser, type types } from "tar/core";

import { dioramaLimits } from "./diorama-limits.ts";
import { problemWithPath } from "./diorama-paths.ts";

/** Each file, its `._` twin from macOS's tar, and one directory for each file. */
const maxEntries = dioramaLimits.maxFiles * 4;
const maxMetaEntryBytes = 16 * 1024;

/** The bytes of the files, and room for headers, padding and the metadata that macOS's tar adds. */
export const maxArchiveBytes = dioramaLimits.maxVersionBytes + 4 * 1024 * 1024;

/** macOS's tar adds extended attributes and resource forks unless told not to. */
export const archiveHint = "On macOS, create it with COPYFILE_DISABLE=1 tar --no-xattrs.";

const fileTypes = new Set<types.EntryTypeName>(["File", "OldFile", "ContiguousFile"]);
const isMacMetadata = (path: string) => {
  const name = path.split("/").at(-1) ?? "";
  return name.startsWith("._") || name === ".DS_Store";
};

const gzipMagic = [0x1f, 0x8b];

export type ArchiveFile = { path: string; content: Uint8Array<ArrayBuffer> };

export type ArchiveRead =
  | { outcome: "file"; file: ArchiveFile }
  | { outcome: "compressed" }
  | { outcome: "too-large" }
  | { outcome: "invalid"; message: string };

const invalid = (message: string) => ({ outcome: "invalid" as const, message });

const problemWithEntry = (entry: EntryData, path: string, paths: ReadonlySet<string>) => {
  if (!fileTypes.has(entry.type)) {
    return `${entry.path} is a ${entry.type} entry: archives may hold only files.`;
  }
  const pathProblem = problemWithPath(path);
  if (pathProblem !== undefined) return pathProblem;
  if (paths.has(path)) return `${path} appears more than once in the archive.`;
  if (entry.size > dioramaLimits.maxFileBytes) {
    return `${path} is larger than ${dioramaLimits.maxFileBytes} bytes.`;
  }
  return undefined;
};

/**
 * Holds one file at a time. Links, devices, invalid paths and sizes past the limits end the archive
 * with a failure. A failure can follow files, so callers keep nothing until the end.
 */
export const readDraftArchive = async function* (
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ArchiveRead, void, undefined> {
  const parser = new Parser({ strict: true, maxMetaEntrySize: maxMetaEntryBytes });
  const paths = new Set<string>();
  let received = 0;
  let entries = 0;
  let total = 0;
  let file: { path: string; content: Uint8Array<ArrayBuffer>; filled: number } | undefined;

  // Releases the reader and does not cancel it when it stops early.
  // The server then drains the rest of the request, and the client still reads the response.
  const reader = body.getReader();
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- the archive is read in order
      const chunk = await reader.read();
      if (chunk.done) parser.end();
      else {
        if (received === 0 && gzipMagic.every((byte, index) => chunk.value[index] === byte)) {
          yield { outcome: "compressed" };
          return;
        }
        received += chunk.value.byteLength;
        if (received > maxArchiveBytes) {
          yield { outcome: "too-large" };
          return;
        }
        parser.push(chunk.value);
      }

      // Only parser errors count as archive errors. Errors of the request itself propagate.
      let event: ParseEvent | undefined;
      for (;;) {
        try {
          event = parser.next();
        } catch (error) {
          yield invalid(
            `This isn't an uncompressed tar archive that can be read: ${error instanceof Error ? error.message : String(error)}. ${archiveHint}`,
          );
          return;
        }
        if (event === undefined) break;
        if (event.type === "end") {
          if (paths.size === 0) yield invalid("The archive holds no files.");
          return;
        }
        if (event.type === "body") {
          if (file) {
            file.content.set(event.data, file.filled);
            file.filled += event.data.byteLength;
          }
        } else if (event.type === "entryEnd") {
          if (file) yield { outcome: "file", file: { path: file.path, content: file.content } };
          file = undefined;
        } else {
          const { entry } = event;
          entries += 1;
          if (entries > maxEntries) {
            yield invalid(`An archive may hold at most ${maxEntries} entries. ${archiveHint}`);
            return;
          }
          const path = entry.path.replace(/^(\.\/)+/, "");
          if (entry.type === "Directory" || isMacMetadata(path)) continue;
          const problem = problemWithEntry(entry, path, paths);
          total += entry.size;
          const overTotal = total > dioramaLimits.maxVersionBytes;
          if (problem !== undefined || overTotal) {
            yield invalid(
              problem ?? `An archive may hold at most ${dioramaLimits.maxVersionBytes} bytes.`,
            );
            return;
          }
          paths.add(path);
          file = { path, content: new Uint8Array(entry.size), filled: 0 };
        }
      }
      if (chunk.done) {
        yield invalid("The archive is truncated.");
        return;
      }
    }
  } finally {
    reader.releaseLock();
  }
};

export const readWholeArchive = async (body: ReadableStream<Uint8Array>) => {
  const files: ArchiveFile[] = [];
  for await (const read of readDraftArchive(body)) {
    if (read.outcome !== "file") return read;
    files.push(read.file);
  }
  return { outcome: "read" as const, files };
};
