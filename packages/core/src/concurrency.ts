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

const claimInterval = 100;
const waiterPresumedGoneAfterMs = 2000;

type Waiter = { seenAt: number; wake: () => void };

const napUntilWoken = async (waiter: Waiter, signal: AbortSignal | undefined) => {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const wake = () => {
    resolve(undefined);
  };
  waiter.wake = wake;
  const timer = setTimeout(wake, claimInterval);
  signal?.addEventListener("abort", wake);
  await promise;
  clearTimeout(timer);
  signal?.removeEventListener("abort", wake);
  waiter.seenAt = performance.now();
};

const heartbeatInterval = 1000;
const holderPresumedGoneAfterMs = 5000;

type Holder = { seenAt: number };

/**
 * Workers can end a request without running its cleanup, so a holder also loses its place once its
 * heartbeats stop.
 */
const createHolders = () => {
  const holders = new Set<Holder>();
  return {
    count: () => {
      for (const holder of holders) {
        if (performance.now() - holder.seenAt >= holderPresumedGoneAfterMs) holders.delete(holder);
      }
      return holders.size;
    },
    add: (onRelease: () => void): AsyncDisposable => {
      const holder: Holder = { seenAt: performance.now() };
      holders.add(holder);
      const heartbeat = setInterval(() => {
        holder.seenAt = performance.now();
        holders.add(holder);
      }, heartbeatInterval);
      let isHeld = true;
      return {
        [Symbol.asyncDispose]: async () => {
          if (!isHeld) return;
          isHeld = false;
          clearInterval(heartbeat);
          holders.delete(holder);
          onRelease();
        },
      };
    },
  };
};

type Holders = ReturnType<typeof createHolders>;

/**
 * Workers end a request that waits only for another request, without running its cleanup. So each
 * waiter has a timer and claims its own turn, and one that stops doing so loses its place.
 */
export const createConcurrencyQueue = (limit: number) => {
  const queues = new Map<string, { running: Holders; waiting: Set<Waiter> }>();

  const acquire = async (key: string, signal?: AbortSignal): Promise<AsyncDisposable> => {
    signal?.throwIfAborted();
    const queue = queues.get(key) ?? { running: createHolders(), waiting: new Set() };
    queues.set(key, queue);

    const firstWaiting = () => {
      for (const waiter of queue.waiting) {
        if (performance.now() - waiter.seenAt < waiterPresumedGoneAfterMs) return waiter;
        queue.waiting.delete(waiter);
      }
      return undefined;
    };
    const wakeNext = () => {
      if (queue.running.count() < limit) firstWaiting()?.wake();
    };

    const holdTurn = () =>
      queue.running.add(() => {
        if (firstWaiting()) wakeNext();
        else if (queue.running.count() === 0 && queues.get(key) === queue) queues.delete(key);
      });

    if (queue.running.count() >= limit || firstWaiting()) {
      const waiter: Waiter = { seenAt: performance.now(), wake: () => undefined };
      queue.waiting.add(waiter);
      try {
        while (queue.running.count() >= limit || firstWaiting() !== waiter) {
          // oxlint-disable-next-line no-await-in-loop -- waits for its turn
          await napUntilWoken(waiter, signal);
          signal?.throwIfAborted();
          queue.waiting.add(waiter);
        }
        return holdTurn();
      } finally {
        queue.waiting.delete(waiter);
        wakeNext();
      }
    }
    return holdTurn();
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
  const open = new Map<string, Holders>();
  return {
    acquire: async (key: string): Promise<Slot> => {
      const holders = open.get(key) ?? createHolders();
      if (holders.count() >= limit) {
        return { outcome: "at-capacity", [Symbol.asyncDispose]: async () => undefined };
      }
      open.set(key, holders);
      const held = holders.add(() => {
        if (holders.count() === 0 && open.get(key) === holders) open.delete(key);
      });
      return { outcome: "acquired", ...held };
    },
  };
};
