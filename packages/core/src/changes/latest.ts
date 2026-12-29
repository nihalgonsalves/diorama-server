import type { Subscription } from "./change-feed.ts";

export type Sink<T> = {
  send: (value: T) => void;
  end: () => void;
  fail: (error: unknown) => void;
};

/** Yields what `start` sends, skipping values replaced while the consumer was busy, until `signal` aborts or `start` ends or fails. */
export const latest = async function* latest<T>(
  start: (sink: Sink<T>) => Subscription,
  signal: AbortSignal | undefined,
): AsyncGenerator<T> {
  let waiting: { value: T } | undefined;
  let ended = false;
  let failure: { error: unknown } | undefined;
  let wake = Promise.withResolvers<undefined>();
  const wakeUp = () => {
    wake.resolve(undefined);
  };
  await using stopping = new AsyncDisposableStack();
  stopping.use(
    start({
      send: (value) => {
        waiting = { value };
        wakeUp();
      },
      end: () => {
        ended = true;
        wakeUp();
      },
      fail: (error) => {
        failure ??= { error };
        wakeUp();
      },
    }),
  );
  signal?.addEventListener("abort", wakeUp);
  stopping.defer(() => {
    signal?.removeEventListener("abort", wakeUp);
  });
  const over = () => ended || signal?.aborted === true;
  for (;;) {
    if (over()) return;
    // oxlint-disable-next-line no-await-in-loop -- waits for each value in turn
    await wake.promise;
    wake = Promise.withResolvers();
    if (over()) return;
    if (failure) throw failure.error;
    if (waiting) {
      const { value } = waiting;
      waiting = undefined;
      yield value;
    }
  }
};
