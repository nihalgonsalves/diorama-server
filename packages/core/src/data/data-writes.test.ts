import type { WriteBatch } from "@diorama-server/protocol/data";
import { describe, expect, it } from "vitest";

import { applyWrites, type StoredDocument } from "./data-writes.ts";

const existing: StoredDocument = {
  path: "tasks/a",
  data: { title: "Buy milk", done: false },
  version: 4,
  bytes: 33,
  createdBy: "a1",
  updatedBy: "a1",
  createdAt: Temporal.Instant.from("2026-01-01T00:00:00Z"),
  updatedAt: Temporal.Instant.from("2026-01-02T00:00:00Z"),
};

const at = Temporal.Instant.from("2026-01-03T00:00:00Z");

const apply = (writes: WriteBatch["writes"]) =>
  applyWrites({ writes }, new Map([[existing.path, existing]]), {
    version: 7,
    authorId: "b2",
    at,
  });

describe("applyWrites", () => {
  it("applies every write at the change's version, keeping who created each document, and when", () => {
    expect(
      apply([
        { op: "update", path: "tasks/a", data: { done: true }, ifVersion: 4 },
        { op: "set", path: "tasks/b", data: { title: "Call Bob" }, ifVersion: null },
      ]),
    ).toStrictEqual({
      outcome: "written",
      version: 7,
      changes: [
        {
          path: "tasks/a",
          document: {
            ...existing,
            data: { title: "Buy milk", done: true },
            version: 7,
            bytes: 67,
            updatedBy: "b2",
            updatedAt: at,
          },
        },
        {
          path: "tasks/b",
          document: {
            path: "tasks/b",
            data: { title: "Call Bob" },
            version: 7,
            bytes: 55,
            createdBy: "b2",
            updatedBy: "b2",
            createdAt: at,
            updatedAt: at,
          },
        },
      ],
    });
  });

  it("counts numbers at the length that Postgres writes", () => {
    const data = { values: Array.from({ length: 1000 }, () => 1e300) };
    expect(apply([{ op: "set", path: "tasks/b", data, ifVersion: null }])).toStrictEqual({
      outcome: "too-large",
      path: "tasks/b",
    });
  });
});
