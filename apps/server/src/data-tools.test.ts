import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import type { Client } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";

import {
  callTool,
  connect,
  createTestOAuthClient,
  signInToMcp,
  startServer,
  structured,
} from "../test/testing.ts";

import {
  queryDataOutputSchema,
  readDataOutputSchema,
  writeDataOutputSchema,
} from "./shared/data-tools.ts";
import { dioramaWithFilesSchema } from "./shared/diorama-tools.ts";

const getDb = useTestDatabase();

const isoMilliseconds = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

const errorText = async (client: Client, name: string, args: Record<string, unknown>) => {
  const result = await callTool(client, name, args);
  expect(result.isError).toBe(true);
  return JSON.stringify(result.content);
};

describe("page data tools", () => {
  it("agents read, query and write page data as the user, under the current version's rules", async () => {
    const appFetch = await startServer(getDb);
    const signIn = async (login: string) => {
      const oauthClient = createTestOAuthClient();
      await signInToMcp(appFetch, oauthClient, login);
      return connect(oauthClient, appFetch);
    };
    const alice = await signIn("alice@example.com");
    const bob = await signIn("bob@example.com");

    const { diorama } = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content: "<p>Tasks</p>",
    });
    const diorama_id = diorama.id;

    const written = await structured(writeDataOutputSchema, alice, "write_data", {
      diorama_id,
      writes: [
        { op: "set", path: "tasks/a", data: { title: "Write", order: 2 }, ifVersion: null },
        { op: "set", path: "tasks/b", data: { title: "Plan", order: 1 }, ifVersion: null },
      ],
    });

    const read = await structured(readDataOutputSchema, alice, "read_data", {
      diorama_id,
      path: "tasks/a",
    });
    expect(read.document).toStrictEqual({
      path: "tasks/a",
      data: { title: "Write", order: 2 },
      version: written.version,
      createdBy: { id: read.your_id, label: "you" },
      updatedBy: { id: read.your_id, label: "you" },
      createdAt: expect.stringMatching(isoMilliseconds) as unknown,
      updatedAt: read.document?.createdAt,
    });
    const missing = await structured(readDataOutputSchema, alice, "read_data", {
      diorama_id,
      path: "tasks/z",
    });
    expect(missing.document).toBeNull();

    const queried = await structured(queryDataOutputSchema, alice, "query_data", {
      diorama_id,
      collection: "tasks",
      orderBy: [{ field: "order", direction: "asc" }],
      limit: 1,
    });
    expect(queried.documents.map(({ path }) => path)).toStrictEqual(["tasks/b"]);

    const queryError = async (query: object) =>
      errorText(alice, "query_data", { diorama_id, collection: "tasks", ...query });
    await expect(
      queryError({ where: [{ field: "$createdAt", op: ">", value: "yesterday" }] }),
    ).resolves.toContain("$createdAt and $updatedAt need an ISO 8601 time");
    await expect(
      queryError({ orderBy: [{ field: "$version", direction: "asc" }] }),
    ).resolves.toContain("or $createdAt or $updatedAt");

    await expect(
      errorText(alice, "write_data", {
        diorama_id,
        writes: [
          { op: "update", path: "tasks/b", data: { done: true }, ifVersion: written.version },
          { op: "set", path: "tasks/a", data: { title: "Again" }, ifVersion: null },
        ],
      }),
    ).resolves.toContain(`tasks/a changed: it is at version ${written.version}`);
    const unchanged = await structured(readDataOutputSchema, alice, "read_data", {
      diorama_id,
      path: "tasks/b",
    });
    expect(unchanged.document?.data).toStrictEqual({ title: "Plan", order: 1 });

    await expect(
      errorText(alice, "read_data", { diorama_id, path: "data/users/someone-else/notes" }),
    ).resolves.toContain("rules don't let you read");

    await expect(errorText(bob, "read_data", { diorama_id, path: "tasks/a" })).resolves.toContain(
      "No such diorama",
    );
    await expect(
      errorText(bob, "write_data", {
        diorama_id,
        writes: [{ op: "delete", path: "tasks/a", ifVersion: written.version }],
      }),
    ).resolves.toContain("No such diorama");
  });
});
