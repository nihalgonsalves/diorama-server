import { describe, expect, it } from "vitest";

import { anchorSchema } from "./anchors.ts";

const element = { kind: "element", selector: "body > h1:nth-of-type(1)" };
const text = (exact: string) => ({ kind: "text", quote: { exact, prefix: "", suffix: "" } });
const group = (parts: unknown[]) => ({ kind: "group", page: "index.html", label: "Group", parts });

const acceptsSelector = (selector: string) =>
  anchorSchema.safeParse(group([element, { kind: "element", selector }])).success;

describe("anchorSchema", () => {
  it("takes a group of element and text parts", () => {
    expect(anchorSchema.safeParse(group([element, text("ten dollars")])).success).toBe(true);
  });

  it("takes the selectors that the picker makes, and no others", () => {
    for (const selector of [
      "body",
      "#main",
      String.raw`#\31 st\.item`,
      "#größe > my-card:nth-of-type(2) > p:nth-of-type(13)",
    ]) {
      expect(acceptsSelector(selector), selector).toBe(true);
    }
    for (const selector of ["", "*", "p", "body p", "body, p", "a:has(b)", "#a:nth-child(2n)"]) {
      expect(acceptsSelector(selector), selector).toBe(false);
    }
  });

  it("refuses groups of one part, more than 20, nested groups and long text parts", () => {
    for (const refused of [
      group([element]),
      group(Array.from({ length: 21 }, () => element)),
      group([element, group([element, element])]),
      group([element, text("a".repeat(501))]),
    ]) {
      expect(anchorSchema.safeParse(refused).success).toBe(false);
    }
  });
});
