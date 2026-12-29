import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { expect, it, vi } from "vitest";

import {
  config,
  connect,
  createTestOAuthClient,
  signInToApp,
  signInToMcp,
  startServer,
  structured,
} from "../../test/testing.ts";
import { dioramaWithFilesSchema } from "../shared/diorama-tools.ts";

const getDb = useTestDatabase();

it("limits a person's open streams, and leaving makes room", async () => {
  const appFetch = await startServer(getDb);
  const oauthClient = createTestOAuthClient();
  await signInToMcp(appFetch, oauthClient, "alice@example.com");
  const client = await connect(oauthClient, appFetch);
  const { diorama } = await structured(dioramaWithFilesSchema, client, "create_diorama", {
    content: "<p>Plan</p>",
  });
  await client.close();
  const { browse } = await signInToApp(appFetch, "alice@example.com");
  const watch = async (topic: "versions" | "comments") => {
    const leaving = new AbortController();
    const { response } = await browse(
      new URL(`/api/dioramas/${diorama.id}/${topic}/events`, config.publicUrl),
      { signal: leaving.signal },
    );
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
    const firstEvent = async (): Promise<string> => {
      const { value = "" } = (await reader?.read()) ?? {};
      return value.includes("event: ") ? value : firstEvent();
    };
    return {
      first: await firstEvent(),
      leave: () => {
        leaving.abort();
      },
    };
  };
  const streams = await Promise.all(
    Array.from({ length: 50 }, async (_, index) => watch(index % 2 ? "versions" : "comments")),
  );
  for (const { first } of streams) expect(first).toContain("event: message");
  expect((await watch("versions")).first).toContain("TOO_MANY_REQUESTS");
  for (const { leave } of streams) leave();
  const next = await vi.waitFor(async () => {
    const reopened = await watch("comments");
    expect(reopened.first).toContain("event: message");
    return reopened;
  });
  next.leave();
});
