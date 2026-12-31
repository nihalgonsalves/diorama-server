import { describe, expect, it } from "vitest";

import type { PageRole } from "../auth/roles.ts";
import type { TypeId } from "../type-ids.ts";

import { allowsData, dataRulesSchema } from "./data-rules.ts";

const alice = "usr_a1";
const bob = "usr_b2";

const as = (role: PageRole, userId: TypeId<"usr"> = bob) => ({ userId, role });

const votes = dataRulesSchema.parse([
  { path: "votes", read: "viewer", write: "owner" },
  { path: "votes/{self}", write: "commenter" },
  { path: "votes/{self}/notes", read: "editor" },
]);

describe("allowsData", () => {
  it("lets only owners in without rules", () => {
    expect(allowsData([], as("owner", alice), "write", "todos/1")).toBe(true);
    expect(allowsData([], as("editor", alice), "read", "todos")).toBe(false);
  });

  it("lets everyone read and each write their own", () => {
    const viewer = as("viewer");
    const commenter = as("commenter");
    expect(allowsData(votes, viewer, "read", "votes")).toBe(true);
    expect(allowsData(votes, viewer, "read", `votes/${alice}`)).toBe(true);
    expect(allowsData(votes, viewer, "write", `votes/${bob}`)).toBe(false);
    expect(allowsData(votes, commenter, "write", `votes/${bob}`)).toBe(true);
    expect(allowsData(votes, commenter, "write", `votes/${alice}`)).toBe(false);
  });

  it("inherits what a longer rule doesn't set, and keeps others' {self} paths to owners", () => {
    const editor = as("editor");
    const commenter = as("commenter");
    expect(allowsData(votes, commenter, "write", `votes/${bob}/notes/n1`)).toBe(true);
    expect(allowsData(votes, commenter, "read", `votes/${bob}/notes/n1`)).toBe(false);
    expect(allowsData(votes, editor, "read", `votes/${bob}/notes`)).toBe(true);
    expect(allowsData(votes, editor, "read", `votes/${alice}/notes`)).toBe(false);
    expect(allowsData(votes, commenter, "read", `votes/${alice}/notes`)).toBe(false);
    expect(allowsData(votes, as("owner", alice), "read", `votes/${bob}/notes`)).toBe(true);
  });

  it("keeps data/users/{id} to that user, even from the owner", () => {
    const owner = as("owner", alice);
    const viewer = as("viewer");
    expect(allowsData([], viewer, "write", `data/users/${bob}/item`)).toBe(true);
    expect(allowsData([], viewer, "read", `data/users/${bob}/item/lists/x`)).toBe(true);
    expect(allowsData([], owner, "read", `data/users/${bob}`)).toBe(false);
    expect(allowsData([], owner, "write", "data/other/x")).toBe(false);
  });
});

describe("dataRulesSchema", () => {
  it("refuses read on documents, rules under data/, repeated paths and unknown keys", () => {
    expect(dataRulesSchema.safeParse([{ path: "votes/{self}", read: "viewer" }]).success).toBe(
      false,
    );
    expect(dataRulesSchema.safeParse([{ path: "data", read: "viewer" }]).success).toBe(false);
    expect(
      dataRulesSchema.safeParse([
        { path: "votes", read: "viewer" },
        { path: "votes", write: "editor" },
      ]).success,
    ).toBe(false);
    expect(dataRulesSchema.safeParse([{ path: "votes" }]).success).toBe(false);
    expect(
      dataRulesSchema.safeParse([{ path: "votes", read: "viewer", wirte: "viewer" }]).success,
    ).toBe(false);
  });
});
