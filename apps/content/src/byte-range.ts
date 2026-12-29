import type { ByteRange } from "@diorama-server/core/content/file-store";

type RequestedRange =
  | { outcome: "whole" }
  | { outcome: "unsatisfiable" }
  | { outcome: "range"; range: ByteRange };

const singleRange = /^bytes=(?:(\d+)-(\d*)|-(\d+))$/i;

/** Malformed ranges, and several at once, get the whole file, as HTTP allows. */
export const requestedRange = (header: string | undefined, size: number): RequestedRange => {
  const match = singleRange.exec(header?.trim() ?? "");
  if (!match) return { outcome: "whole" };
  const [, first, last, suffixLength] = match;
  const range =
    suffixLength === undefined
      ? { firstByte: Number(first), lastByte: last ? Math.min(Number(last), size - 1) : size - 1 }
      : { firstByte: Math.max(size - Number(suffixLength), 0), lastByte: size - 1 };
  if (last && Number(last) < Number(first)) return { outcome: "whole" };
  return range.firstByte > range.lastByte
    ? { outcome: "unsatisfiable" }
    : { outcome: "range", range };
};
