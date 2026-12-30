import { setTimeout as sleep } from "node:timers/promises";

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

type Browse = Awaited<ReturnType<typeof signInToApp>>["browse"];

const openStream = async (browse: Browse, path: string) => {
  const leaving = new AbortController();
  const { response } = await browse(new URL(path, config.publicUrl), { signal: leaving.signal });
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  const nextEvent = async (): Promise<string> => {
    const { value = "", done = true } = (await reader?.read()) ?? {};
    if (done) throw new Error("The stream ended");
    return value.includes("event: ") ? value : nextEvent();
  };
  return {
    nextEvent,
    leave: () => {
      leaving.abort();
    },
  };
};

const connectAs = async (appFetch: typeof fetch, login: string) => {
  const oauthClient = createTestOAuthClient();
  await signInToMcp(appFetch, oauthClient, login);
  return connect(oauthClient, appFetch);
};

const publish = async (client: Awaited<ReturnType<typeof connectAs>>, title: string) =>
  structured(dioramaWithFilesSchema, client, "create_diorama", {
    content: `<title>${title}</title>`,
  });

it("limits a person's open streams, and leaving makes room", async () => {
  const appFetch = await startServer(getDb);
  const client = await connectAs(appFetch, "alice@example.com");
  const { diorama } = await publish(client, "Plan");
  await client.close();
  const { browse } = await signInToApp(appFetch, "alice@example.com");
  const watch = async (topic: "versions" | "comments") => {
    const { nextEvent, leave } = await openStream(
      browse,
      `/api/dioramas/${diorama.id}/${topic}/events`,
    );
    return { first: await nextEvent(), leave };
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

it("the library's stream stays silent about dioramas its viewer may not see", async () => {
  const appFetch = await startServer(getDb);
  const [alices, bobs] = await Promise.all([
    connectAs(appFetch, "alice@example.com"),
    connectAs(appFetch, "bob@example.com"),
  ]);
  const { browse } = await signInToApp(appFetch, "alice@example.com");
  const { nextEvent, leave } = await openStream(browse, "/api/library/events");
  await expect(nextEvent()).resolves.toContain('"scope":"direct"');

  const next = nextEvent();
  await publish(bobs, "Bob's secret");
  const silence = Temporal.Duration.from({ seconds: 1 });
  await expect(Promise.race([next, sleep(silence.total("milliseconds"), "silent")])).resolves.toBe(
    "silent",
  );

  await publish(alices, "Alice's own");
  const changed = await next;
  expect(changed).toContain("Alice's own");
  expect(changed).not.toContain("Bob's secret");
  leave();
  await Promise.all([alices.close(), bobs.close()]);
});

it.each(["/api/library/events", "/api/library/deleted/events"])(
  "%s refuses an invalid page",
  async (path) => {
    const appFetch = await startServer(getDb);
    const { browse } = await signInToApp(appFetch, "alice@example.com");
    const { response } = await browse(new URL(`${path}?page=0`, config.publicUrl));
    expect(response.status).toBe(400);
  },
);
