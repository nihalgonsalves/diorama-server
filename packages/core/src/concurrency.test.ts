import { expect, it, vi } from "vitest";

import { createConcurrencyLimiter, createConcurrencyQueue } from "./concurrency.ts";

it("runs a key's tasks in turn over the limit, without holding up other keys", async () => {
  const queue = createConcurrencyQueue(2);
  const started: string[] = [];
  const start = (key: string, name: string) => {
    const work = Promise.withResolvers<string>();
    const result = queue.run(key, async () => {
      started.push(name);
      return work.promise;
    });
    return { ...work, result };
  };
  const first = start("alice", "a1");
  const second = start("alice", "a2");
  const third = start("alice", "a3");
  const other = start("bob", "b1");
  await vi.waitFor(() => {
    expect(started).toStrictEqual(["a1", "a2", "b1"]);
  });

  first.reject(new Error("failed"));
  await expect(first.result).rejects.toThrow("failed");
  third.resolve("done");
  await expect(third.result).resolves.toBe("done");
  expect(started).toStrictEqual(["a1", "a2", "b1", "a3"]);

  second.resolve("done");
  other.resolve("done");
  await expect(Promise.all([second.result, other.result])).resolves.toStrictEqual(["done", "done"]);
});

it("never runs a task whose signal aborts while it waits, and passes its turn on", async () => {
  const queue = createConcurrencyQueue(1);
  const work = Promise.withResolvers<string>();
  const running = queue.run("alice", async () => work.promise);
  const leaving = new AbortController();
  const ran: string[] = [];
  const abandoned = queue.run("alice", async () => ran.push("abandoned"), leaving.signal);
  const next = queue.run("alice", async () => ran.push("next"));
  leaving.abort(new Error("gone"));
  await expect(abandoned).rejects.toThrow("gone");
  work.resolve("done");
  await Promise.all([running, next]);
  expect(ran).toStrictEqual(["next"]);
});

it("refuses a key's slots over the limit, and releasing a slot twice frees only one", async () => {
  const limiter = createConcurrencyLimiter(2);
  const outcomeFor = async (key: string) => (await limiter.acquire(key)).outcome;
  const first = await limiter.acquire("alice");
  await limiter.acquire("alice");
  await expect(outcomeFor("alice")).resolves.toBe("at-capacity");
  await expect(outcomeFor("bob")).resolves.toBe("acquired");
  await first[Symbol.asyncDispose]();
  await first[Symbol.asyncDispose]();
  await expect(outcomeFor("alice")).resolves.toBe("acquired");
  await expect(outcomeFor("alice")).resolves.toBe("at-capacity");
});
