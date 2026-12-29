import { describe, expect, it } from "vitest";

import { initialPageState, nextPageState, type PageEvent } from "./page-state.ts";

const ready = (id: string, path = "/"): PageEvent => ({ type: "ready", id, path });
const hide = (id: string): PageEvent => ({ type: "hide", id });
const settled: PageEvent = { type: "settled" };
const statusAfter = (...events: PageEvent[]) =>
  events.reduce(nextPageState, initialPageState).status;

describe("nextPageState", () => {
  it.each([
    ["a page's ready before its load", [ready("a"), settled], "ready"],
    ["a page without the runtime", [ready("a"), hide("a"), settled], "without-runtime"],
    ["a page without the runtime, first", [settled], "without-runtime"],
    ["a page after one without the runtime", [settled, ready("b"), settled], "ready"],
    [
      "the next page's ready before the left page's hide",
      [ready("a"), ready("b"), hide("a")],
      "ready",
    ],
    ["a page left for one not yet loaded", [ready("a"), hide("a")], "between"],
  ])("%s", (_, events, status) => {
    expect(statusAfter(...events)).toBe(status);
  });

  it("a page reports the diorama file it shows", () => {
    expect(nextPageState(initialPageState, ready("a", "/docs/?page=2"))).toMatchObject({
      file: "docs/index.html",
    });
  });
});
