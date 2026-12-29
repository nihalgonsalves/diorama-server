export const mapConcurrently = async <T, R>(
  items: readonly T[],
  limit: number,
  map: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = [];
  const nextEntries = items.entries();
  const worker = async () => {
    for (const [index, item] of nextEntries) {
      // oxlint-disable-next-line no-await-in-loop -- each worker runs its share in sequence
      results[index] = await map(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

/** Gives each key's callers their turns in order. One whose `signal` aborts while it waits never gets one. */
export const createConcurrencyQueue = (limit: number) => {
  const queues = new Map<
    string,
    { running: number; waiting: Set<PromiseWithResolvers<undefined>> }
  >();

  const acquire = async (key: string, signal?: AbortSignal): Promise<AsyncDisposable> => {
    signal?.throwIfAborted();
    const queue = queues.get(key) ?? { running: 0, waiting: new Set() };
    queues.set(key, queue);
    if (queue.running < limit) queue.running += 1;
    else {
      const turn = Promise.withResolvers<undefined>();
      const abandon = () => {
        queue.waiting.delete(turn);
        turn.reject(signal?.reason);
      };
      queue.waiting.add(turn);
      signal?.addEventListener("abort", abandon);
      try {
        await turn.promise;
      } finally {
        signal?.removeEventListener("abort", abandon);
      }
    }
    let isHeld = true;
    return {
      [Symbol.asyncDispose]: async () => {
        if (!isHeld) return;
        isHeld = false;
        const [next] = queue.waiting;
        if (next) {
          queue.waiting.delete(next);
          next.resolve(undefined);
        } else {
          queue.running -= 1;
          if (queue.running === 0) queues.delete(key);
        }
      },
    };
  };

  return {
    acquire,
    run: async <T>(key: string, task: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
      const turn = await acquire(key, signal);
      try {
        return await task();
      } finally {
        await turn[Symbol.asyncDispose]();
      }
    },
  };
};

export type Slot = AsyncDisposable & { outcome: "acquired" | "at-capacity" };

export const createConcurrencyLimiter = (limit: number) => {
  const open = new Map<string, number>();
  return {
    acquire: async (key: string): Promise<Slot> => {
      const count = open.get(key) ?? 0;
      if (count >= limit) {
        return { outcome: "at-capacity", [Symbol.asyncDispose]: async () => undefined };
      }
      open.set(key, count + 1);
      let isHeld = true;
      return {
        outcome: "acquired",
        [Symbol.asyncDispose]: async () => {
          if (!isHeld) return;
          isHeld = false;
          const remaining = (open.get(key) ?? 1) - 1;
          if (remaining === 0) open.delete(key);
          else open.set(key, remaining);
        },
      };
    },
  };
};
