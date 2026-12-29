import { describe, expect, it } from "vitest";

import { dioramaLimits } from "./diorama-limits.ts";
import { applyTextEdits, findOccurrence } from "./text-edits.ts";

const nativeOccurrence = (text: string, pattern: string) => {
  const at = text.indexOf(pattern);
  if (at === -1) return { type: "not-found" };
  return text.includes(pattern, at + 1) ? { type: "ambiguous" } : { type: "once", at };
};

const stringsUpTo = (length: number): string[] =>
  length === 0
    ? [""]
    : ["", ...stringsUpTo(length - 1).flatMap((rest) => [`a${rest}`, `b${rest}`])];

describe("findOccurrence", () => {
  it("agrees with indexOf on every short text and pattern of two letters", () => {
    const texts = stringsUpTo(9);
    const patterns = stringsUpTo(5).filter((pattern) => pattern !== "");
    const differing = texts.flatMap((text) =>
      patterns
        .filter(
          (pattern) =>
            JSON.stringify(findOccurrence(text, pattern)) !==
            JSON.stringify(nativeOccurrence(text, pattern)),
        )
        .map((pattern) => ({ text, pattern })),
    );
    expect(differing).toStrictEqual([]);
  });

  it("stays fast on a repetitive text, which takes indexOf seconds", () => {
    const text = "a".repeat(dioramaLimits.maxFileBytes);
    const pattern = `${"a".repeat(2048)}b${"a".repeat(2047)}`;
    const start = performance.now();
    expect(findOccurrence(text, pattern)).toStrictEqual({ type: "not-found" });
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("applyTextEdits", () => {
  it("lets other work run between edits", async () => {
    let turns = 0;
    const timer = setInterval(() => {
      turns += 1;
    });
    const text = `${"a".repeat(dioramaLimits.maxFileBytes - 100)}0123456789`;
    const edits = Array.from("0123456789", (digit) => ({ oldText: digit, newText: "" }));
    await applyTextEdits(text, edits);
    clearInterval(timer);
    expect(turns).toBeGreaterThan(1);
  });

  it("stops at the edit that makes the file too large", async () => {
    const newText = "b".repeat(dioramaLimits.maxFileBytes);
    await expect(
      applyTextEdits("a1", [
        { oldText: "a", newText: "" },
        { oldText: "1", newText: `${newText}b` },
        { oldText: "missing", newText: "" },
      ]),
    ).resolves.toStrictEqual({ outcome: "failed", editIndex: 1, reason: "too-large" });
  });
});
