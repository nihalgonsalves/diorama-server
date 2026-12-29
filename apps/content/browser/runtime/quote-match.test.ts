import type { MarkerTarget } from "@diorama-server/protocol/runtime";
import { describe, expect, it } from "vitest";

import { createQuoteMatcher, deferred } from "./quote-match.ts";

type Quote = NonNullable<MarkerTarget["quote"]>;

const quoteIn = (text: string, exact: string, context = 32): Quote => {
  const start = text.indexOf(exact);
  return {
    exact,
    prefix: text.slice(Math.max(0, start - context), start),
    suffix: text.slice(start + exact.length, start + exact.length + context),
  };
};

const matched = (text: string, quote: Quote, expectedStart = 0) => {
  const match = createQuoteMatcher()(text)(quote, expectedStart);
  if (match === deferred) throw new Error("deferred without a deadline");
  return match && { text: text.slice(match.start, match.end), approximate: match.approximate };
};

const before =
  "Our plans start at ten dollars a month. Every plan includes unlimited projects and priority support from our team.";

describe("createQuoteMatcher", () => {
  it("finds an unchanged quote exactly", () => {
    const quote = quoteIn(before, "unlimited projects and priority support");
    expect(matched(before, quote)).toStrictEqual({
      text: "unlimited projects and priority support",
      approximate: false,
    });
  });

  it("prefers the occurrence whose context matches, over the nearest", () => {
    const text = "Save draft. Cancel. Save changes. Close.";
    const quote = { exact: "Save", prefix: "Cancel. ", suffix: " changes" };
    const match = createQuoteMatcher()(text)(quote, 0);
    expect(match).toStrictEqual({ start: 20, end: 24, approximate: false });
  });

  it("finds a quote whose whitespace changed exactly, mapped back to the new text", () => {
    const quote = quoteIn(before, "unlimited projects and priority support");
    const reformatted = before.replace("projects and priority", "projects\n      and   priority");
    expect(matched(reformatted, quote)).toStrictEqual({
      text: "unlimited projects\n      and   priority support",
      approximate: false,
    });
  });

  it("finds an edited quote approximately", () => {
    const quote = quoteIn(before, "Every plan includes unlimited projects and priority support");
    const after = before.replace("unlimited projects", "unlimited workspaces");
    expect(matched(after, quote, before.indexOf("Every"))).toStrictEqual({
      text: "Every plan includes unlimited workspaces and priority support",
      approximate: true,
    });
  });

  it("finds an edited quote that moved far from where it was", () => {
    const quote = quoteIn(before, "Every plan includes unlimited projects and priority support");
    const after = `${"Lorem ipsum dolor sit amet. ".repeat(500)}${before.replace("priority", "fast")}`;
    expect(matched(after, quote, before.indexOf("Every"))).toStrictEqual({
      text: "Every plan includes unlimited projects and fast support",
      approximate: true,
    });
  });

  it("chooses the approximate match whose context matches", () => {
    const quote = quoteIn(before, "priority support from our team");
    const after = `Partners get priority supply from our teams. ${before.replace("support", "support desk")}`;
    expect(matched(after, quote)?.text).toMatch(/^priority support desk from our team/);
  });

  it("finds nothing when the quote was rewritten", () => {
    const quote = quoteIn(before, "Every plan includes unlimited projects and priority support");
    const after =
      "Our plans start at ten dollars a month. Contact sales for an enterprise agreement.";
    expect(matched(after, quote)).toBeUndefined();
  });

  it("needs a short quote's context to match approximately", () => {
    const quote = quoteIn(before, "ten dollars");
    expect(matched(before.replace("ten dollars", "ten Dollars"), quote)?.approximate).toBe(true);
    expect(
      matched("A ten Dollars note was found on the floor of the station.", quote),
    ).toBeUndefined();
  });

  it("past the deadline, runs one search a pass, defers the rest, and keeps results until the text changes", () => {
    const matcher = createQuoteMatcher();
    const text = before.replace("priority", "fast");
    const edited = quoteIn(before, "unlimited projects and priority support");
    const unchanged = quoteIn(before, "ten dollars a month");

    const firstPass = matcher(text);
    expect(firstPass(edited, 0, -1)).toMatchObject({ approximate: true });
    expect(firstPass(unchanged, 0, -1)).toBe(deferred);

    const secondPass = matcher(text);
    expect(secondPass(edited, 0, -1)).toMatchObject({ approximate: true });
    expect(secondPass(unchanged, 0, -1)).toMatchObject({ approximate: false });

    const changed = matcher(`${text} More.`);
    expect(changed(unchanged, 0, -1)).toMatchObject({ approximate: false });
    expect(changed(edited, 0, -1)).toBe(deferred);
  });
});
