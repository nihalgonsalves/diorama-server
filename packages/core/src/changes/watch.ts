import type { DioramaChanges, ChangeFeed, ChangeTopic, Subscription } from "./change-feed.ts";

const accessRecheckInterval = Temporal.Duration.from({ minutes: 1 });

/**
 * Runs `refresh` now, when the feed opens, and after each accepted change. It runs one refresh at a
 * time. A burst of changes waits for one refresh. Refreshes read under the reader's own rules, so
 * the rules authorize what they send.
 */
export const watchChanges = <Topic extends ChangeTopic>({
  changes,
  dioramaId,
  topic,
  refresh,
  needsRefresh = () => true,
  followsAccess = false,
  onError,
}: {
  changes: ChangeFeed;
  dioramaId: string;
  topic: Topic;
  /** `signal` aborts when the watch is disposed. */
  refresh: (signal: AbortSignal) => Promise<void>;
  /** Runs in order with refreshes, so it sees what the last one read. */
  needsRefresh?: (change: DioramaChanges[Topic]) => boolean;
  /** Also refreshes at an interval, as some access ends without telling the feed. */
  followsAccess?: boolean;
  onError: (error: unknown) => void;
}): Subscription => {
  let queue = Promise.resolve();
  const disposed = new AbortController();
  const serially = (task: () => Promise<void> | void) => {
    queue = queue
      .then(async () => {
        if (!disposed.signal.aborted) await task();
      })
      .catch(onError);
  };
  let refreshQueued = false;
  const queueRefresh = () => {
    if (refreshQueued) return;
    refreshQueued = true;
    serially(async () => {
      refreshQueued = false;
      await refresh(disposed.signal);
    });
  };

  queueRefresh();
  const subscription = new AsyncDisposableStack();
  if (followsAccess) {
    const periodic = setInterval(queueRefresh, accessRecheckInterval.total("milliseconds"));
    subscription.defer(() => {
      clearInterval(periodic);
    });
    subscription.use(
      changes.subscribe(dioramaId, "access", { onOpen: queueRefresh, onChange: queueRefresh }),
    );
  }
  subscription.use(
    changes.subscribe(dioramaId, topic, {
      onOpen: queueRefresh,
      onChange: (change) => {
        // A queued refresh hasn't read yet, so it covers this change too.
        if (refreshQueued) return;
        serially(() => {
          if (!refreshQueued && needsRefresh(change)) queueRefresh();
        });
      },
    }),
  );
  subscription.defer(async () => {
    disposed.abort();
    await queue;
  });
  return subscription;
};
