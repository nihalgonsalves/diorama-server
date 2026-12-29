import { useStarted } from "@diorama-server/storage-sqlite/test-storage";
import { expect, it, vi } from "vitest";

import { startWorker } from "./test-storage.ts";

const worker = useStarted(async (closing) => {
  const miniflare = await startWorker(closing, "concurrency-testing-worker.ts", {
    name: "queue",
    env: { SELF: { type: "worker", worker: "queue" } },
  });
  return { url: await miniflare.ready };
});

const ask = async (path: string) => fetch(new URL(path, worker().url));

const statuses = async () =>
  Promise.all(Array.from({ length: 20 }, async () => (await ask("/")).status));

it("gives requests that wait for others their turns, on Workers too", async () => {
  const allAnswered = Array.from({ length: 20 }, () => 200);
  await expect(statuses()).resolves.toStrictEqual(allAnswered);
  await expect(statuses()).resolves.toStrictEqual(allAnswered);
});

it(
  "frees the slots and turns of requests that Workers cancelled",
  { timeout: 20_000 },
  async () => {
    await ask("/cancel-holders");
    await expect(ask("/slot").then(async (answer) => answer.text())).resolves.toBe("at-capacity");
    await vi.waitFor(
      async () => {
        await expect(ask("/slot").then(async (answer) => answer.text())).resolves.toBe("acquired");
      },
      { timeout: 10_000, interval: 250 },
    );
    expect((await ask("/")).status).toBe(200);
  },
);
