import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ChangeFeed } from "./change-feed.ts";
import { watchChanges } from "./watch.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const setUp = () => {
  const refresh = vi.fn<() => Promise<void>>().mockResolvedValue();
  const listeners: (() => void)[] = [];
  const changes: ChangeFeed = {
    subscribe: (_, { onOpen }) => {
      listeners.push(onOpen);
      return new AsyncDisposableStack();
    },
  };
  const subscription = watchChanges({
    changes,
    source: { subjectId: "org", topic: "org-library" },
    refreshAtMostEvery: Temporal.Duration.from({ seconds: 1 }),
    refresh,
    onError: (error) => {
      throw error;
    },
  });
  const change = () => {
    for (const listener of listeners) listener();
  };
  return { refresh, subscription, change };
};

it("a burst of changes refreshes once more when the gap ends, and a lone change at once", async () => {
  const { refresh, subscription, change } = setUp();
  await vi.advanceTimersByTimeAsync(0);
  expect(refresh).toHaveBeenCalledTimes(1);

  for (let changed = 0; changed < 5; changed += 1) change();
  await vi.advanceTimersByTimeAsync(900);
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(100);
  expect(refresh).toHaveBeenCalledTimes(2);

  await vi.advanceTimersByTimeAsync(5000);
  change();
  await vi.advanceTimersByTimeAsync(0);
  expect(refresh).toHaveBeenCalledTimes(3);
  await subscription[Symbol.asyncDispose]();
});

it("a refresh that waits for the gap doesn't run after the watch ends", async () => {
  const { refresh, subscription, change } = setUp();
  await vi.advanceTimersByTimeAsync(0);
  change();
  await subscription[Symbol.asyncDispose]();
  await vi.advanceTimersByTimeAsync(5000);
  expect(refresh).toHaveBeenCalledTimes(1);
});
