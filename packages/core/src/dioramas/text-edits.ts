import { setImmediate } from "node:timers/promises";

import { dioramaLimits } from "./diorama-limits.ts";

export type TextEdit = { oldText: string; newText: string };

type Occurrence = { type: "once"; at: number } | { type: "not-found" } | { type: "ambiguous" };

type TextEditResult =
  | { outcome: "edited"; text: string }
  | { outcome: "failed"; editIndex: number; reason: "not-found" | "ambiguous" | "too-large" };

/**
 * Knuth–Morris–Pratt. `indexOf` compares up to `text.length * pattern.length` characters, so a
 * repetitive text could block the event loop for seconds.
 */
export const findOccurrence = (text: string, pattern: string): Occurrence => {
  const fallbacks = new Uint32Array(pattern.length);
  const matchedAfter = (matched: number, code: number) => {
    let length = matched;
    while (length > 0 && pattern.charCodeAt(length) !== code) length = fallbacks[length - 1] ?? 0;
    return pattern.charCodeAt(length) === code ? length + 1 : length;
  };

  let matched = 0;
  for (let index = 1; index < pattern.length; index += 1) {
    matched = matchedAfter(matched, pattern.charCodeAt(index));
    fallbacks[index] = matched;
  }

  let occurrence: Occurrence = { type: "not-found" };
  matched = 0;
  for (let index = 0; index < text.length; index += 1) {
    matched = matchedAfter(matched, text.charCodeAt(index));
    if (matched === pattern.length) {
      if (occurrence.type === "once") return { type: "ambiguous" };
      occurrence = { type: "once", at: index + 1 - pattern.length };
      matched = fallbacks[matched - 1] ?? 0;
    }
  }
  return occurrence;
};

export const applyTextEdits = async (
  text: string,
  edits: readonly TextEdit[],
): Promise<TextEditResult> => {
  let current = text;
  for (const [editIndex, { oldText, newText }] of edits.entries()) {
    const occurrence = findOccurrence(current, oldText);
    if (occurrence.type !== "once") {
      return { outcome: "failed", editIndex, reason: occurrence.type };
    }
    const { at } = occurrence;
    current = current.slice(0, at) + newText + current.slice(at + oldText.length);
    if (current.length > dioramaLimits.maxFileBytes) {
      return { outcome: "failed", editIndex, reason: "too-large" };
    }
    // oxlint-disable-next-line no-await-in-loop -- a search blocks the event loop, so requests get a turn between edits
    await setImmediate();
  }
  return { outcome: "edited", text: current };
};
