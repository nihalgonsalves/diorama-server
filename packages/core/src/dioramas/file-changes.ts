import { utf8 } from "../crypto/encoding.ts";

import { dioramaLimits } from "./diorama-limits.ts";
import type { VersionFile } from "./diorama-store.ts";
import { applyTextEdits, type TextEdit } from "./text-edits.ts";

export type NewFile = { path: string; content: Uint8Array<ArrayBuffer> };
export type StoredFile = Pick<VersionFile, "path" | "sha256" | "size">;
export type PublishFile = NewFile | StoredFile;

export type FileChanges = {
  files?: readonly NewFile[];
  /** Each edit applies to its file in the state that the earlier edits left. */
  edits?: readonly (TextEdit & { path: string })[];
  remove?: readonly string[];
};

type ChangesResult =
  | { outcome: "changed"; files: PublishFile[] }
  | { outcome: "invalid"; message: string };

const invalid = (problem: string) => ({
  outcome: "invalid" as const,
  message: `${problem} Nothing was changed.`,
});

export const patched = <File extends { path: string }>(
  baseFiles: readonly File[],
  changed: readonly File[],
  remove: readonly string[] = [],
) => {
  const replaced = new Set([...remove, ...changed.map((file) => file.path)]);
  return [...baseFiles.filter((file) => !replaced.has(file.path)), ...changed];
};

const pathsChangedTwoWays = (...changes: ReadonlySet<string>[]) =>
  [...new Set(changes.flatMap((paths) => [...paths]))].filter(
    (path) => changes.filter((paths) => paths.has(path)).length > 1,
  );

const problemWithEdit = (
  path: string,
  index: number | undefined,
  reason: "not-found" | "ambiguous" | "too-large",
) => {
  const edit = `edits[${index}]`;
  const where = `in ${path}, as the edits before it left it`;
  switch (reason) {
    case "not-found":
      return `${edit}.old_text was not found ${where}.`;
    case "ambiguous":
      return `${edit}.old_text occurs more than once ${where}: include more surrounding text.`;
    case "too-large":
      return `${edit} makes ${path} larger than ${dioramaLimits.maxFileBytes} bytes.`;
    default:
      return reason satisfies never;
  }
};

export const applyChanges = async (
  baseFiles: readonly VersionFile[],
  { files = [], edits = [], remove = [] }: FileChanges,
  readText: (file: VersionFile) => Promise<string | undefined>,
): Promise<ChangesResult> => {
  if (files.length + edits.length + remove.length === 0) {
    return invalid("Give at least one change in files, edits or remove.");
  }
  const [conflicting] = pathsChangedTwoWays(
    new Set(files.map((file) => file.path)),
    new Set(edits.map((edit) => edit.path)),
    new Set(remove),
  );
  if (conflicting !== undefined) {
    return invalid(`${conflicting} may be in only one of files, edits and remove.`);
  }

  const editsByPath = Map.groupBy(
    edits.map((edit, index) => ({ ...edit, index })),
    (edit) => edit.path,
  );
  const readFiles = await Promise.all(
    [...editsByPath].map(async ([path, fileEdits]) => {
      const file = baseFiles.find((candidate) => candidate.path === path);
      if (!file) return invalid(`There is no file at ${path} to edit: add it with files.`);
      const text = await readText(file);
      if (text === undefined) return invalid(`${path} is ${file.contentType}, not UTF-8 text.`);
      return { outcome: "read" as const, path, fileEdits, text };
    }),
  );
  const edited: NewFile[] = [];
  for (const read of readFiles) {
    if (read.outcome === "invalid") return read;
    const { path, fileEdits, text } = read;
    // oxlint-disable-next-line no-await-in-loop -- in parallel, the searches of all files would block the event loop together
    const result = await applyTextEdits(text, fileEdits);
    if (result.outcome === "failed") {
      return invalid(problemWithEdit(path, fileEdits[result.editIndex]?.index, result.reason));
    }
    edited.push({ path, content: utf8.encode(result.text) });
  }
  return {
    outcome: "changed",
    files: patched<PublishFile>(baseFiles, [...files, ...edited], remove),
  };
};
