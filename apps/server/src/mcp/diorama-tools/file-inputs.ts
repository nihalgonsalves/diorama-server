import { utf8 } from "@diorama-server/core/crypto/encoding";

export const encodeFiles = (files: { path: string; content: string }[]) =>
  files.map((file) => ({ path: file.path, content: utf8.encode(file.content) }));

export const textEdits = (edits: { path: string; old_text: string; new_text: string }[]) =>
  edits.map(({ path, old_text: oldText, new_text: newText }) => ({ path, oldText, newText }));
