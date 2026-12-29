import { mapConcurrently } from "../../concurrency.ts";
import { type DioramaLocation, type FileStore, streamStored } from "../../content/file-store.ts";
import { utf8 } from "../../crypto/encoding.ts";
import { isTextContentType } from "../content-types.ts";
import type { VersionFile } from "../diorama-store.ts";

const uploadConcurrency = 8;

export const createStoredFiles = (files: FileStore) => {
  const readText = async (location: DioramaLocation, file: VersionFile) =>
    isTextContentType(file.contentType)
      ? utf8.decode(await new Response(await streamStored(files, location, file.sha256)).bytes())
      : undefined;

  const textFileIn = async (location: DioramaLocation, held: VersionFile[], path: string) => {
    const file = held.find((candidate) => candidate.path === path);
    if (!file) return { outcome: "missing-file" as const, files: held };
    const text = await readText(location, file);
    if (text === undefined) return { outcome: "not-text" as const, file };
    return { outcome: "read" as const, file, text };
  };

  const uploadContents = async (
    location: DioramaLocation,
    contents: Iterable<[string, Uint8Array<ArrayBuffer>]>,
  ) => {
    await mapConcurrently([...contents], uploadConcurrency, async ([sha256, content]) =>
      files.put(location, sha256, content),
    );
    return { outcome: "stored" as const };
  };

  const copyContents = async (
    from: DioramaLocation,
    to: DioramaLocation,
    sha256s: ReadonlySet<string>,
  ) => {
    await mapConcurrently([...sha256s], uploadConcurrency, async (sha256) =>
      files.copy(from, to, sha256),
    );
  };

  return { readText, textFileIn, uploadContents, copyContents };
};

export type StoredFiles = ReturnType<typeof createStoredFiles>;
