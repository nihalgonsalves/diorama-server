import { sha256Hex } from "../crypto/digest.ts";

import { contentTypeFor } from "./content-types.ts";
import { dioramaLimits } from "./diorama-limits.ts";
import { entryFile as entryPath, problemWithPath } from "./diorama-paths.ts";
import type { VersionFile } from "./diorama-store.ts";
import type { PublishFile, StoredFile } from "./file-changes.ts";

const sizeOf = (file: PublishFile) => ("content" in file ? file.content.byteLength : file.size);

const tooManyFiles = `At most ${dioramaLimits.maxFiles} files per version`;
const tooManyBytes = `A version may hold at most ${dioramaLimits.maxVersionBytes} bytes`;

/** Every check but the entry page's, so files can be checked one by one as they upload. */
export const problemWithLimits = (files: readonly { path: string; size: number }[]) => {
  const limits = dioramaLimits;
  if (files.length > limits.maxFiles) return tooManyFiles;
  for (const { path } of files) {
    const pathProblem = problemWithPath(path);
    if (pathProblem !== undefined) return pathProblem;
  }
  if (new Set(files.map((file) => file.path)).size !== files.length) {
    return "Each path may appear only once";
  }
  const tooLarge = files.find((file) => file.size > limits.maxFileBytes);
  if (tooLarge) return `${tooLarge.path} is larger than ${limits.maxFileBytes} bytes`;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > limits.maxVersionBytes) return tooManyBytes;
  return undefined;
};

export const problemWithFiles = (files: PublishFile[]) =>
  problemWithLimits(files.map((file) => ({ path: file.path, size: sizeOf(file) }))) ??
  (files.some((file) => file.path === entryPath)
    ? undefined
    : `Every version needs an ${entryPath}`);

export const versionFile = ({ path, sha256, size }: StoredFile): VersionFile => ({
  path,
  sha256,
  size,
  contentType: contentTypeFor(path),
});

export const hashFiles = async (publishFiles: readonly PublishFile[]) => {
  const contents = new Map<string, Uint8Array<ArrayBuffer>>();
  const versionFiles = await Promise.all(
    publishFiles.map(async (file) => {
      if (!("content" in file)) return versionFile(file);
      const { path, content } = file;
      const sha256 = await sha256Hex(content);
      contents.set(sha256, content);
      return versionFile({ path, sha256, size: content.byteLength });
    }),
  );
  return { versionFiles, contents };
};

type HashedFile = Pick<VersionFile, "path" | "sha256">;

const pathsOf = (files: readonly HashedFile[]) => files.map((file) => file.path);

export const compareFiles = (before: readonly HashedFile[], after: readonly HashedFile[]) => {
  const hashesBefore = new Map(before.map((file) => [file.path, file.sha256]));
  const pathsAfter = new Set(after.map((file) => file.path));
  return {
    addedPaths: pathsOf(after.filter((file) => !hashesBefore.has(file.path))),
    changedPaths: pathsOf(
      after.filter(
        (file) => hashesBefore.has(file.path) && hashesBefore.get(file.path) !== file.sha256,
      ),
    ),
    removedPaths: pathsOf(before.filter((file) => !pathsAfter.has(file.path))),
  };
};

export const writtenAndRemoved = (before: readonly HashedFile[], after: readonly HashedFile[]) => {
  const { addedPaths, changedPaths, removedPaths } = compareFiles(before, after);
  return { changedPaths: [...changedPaths, ...addedPaths], removedPaths };
};
