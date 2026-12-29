import { describe, expect, it } from "vitest";
import * as z from "zod/mini";

import { documentDataSchema } from "./data.ts";

describe("documentDataSchema", () => {
  it("refuses __proto__ fields at any depth, which parsing would otherwise drop", () => {
    for (const json of ['{"__proto__":1}', '{"a":[{"__proto__":1}]}']) {
      expect(z.safeParse(documentDataSchema, JSON.parse(json)).success).toBe(false);
    }
    expect(z.safeParse(documentDataSchema, { a: [{ b: 1 }] }).success).toBe(true);
  });

  it("refuses text that Postgres can't store, at any depth", () => {
    for (const refused of [{ a: ["\0"] }, { a: { "\0": 1 } }, { a: "\ud83d" }]) {
      expect(z.safeParse(documentDataSchema, refused).success).toBe(false);
    }
    expect(z.safeParse(documentDataSchema, { a: ["😀"] }).success).toBe(true);
  });
});
