import type {
  ChangeFeed,
  Changes,
  ChangeSource,
  ChangeTopic,
  Subscription,
} from "./change-feed.ts";

/** Bounds how long access that ended without telling the feed stays in use. */
export const accessRecheckInterval = Temporal.Duration.from({ minutes: 1 });

/**
 * Runs `refresh` now, when the feed opens, and after each accepted change. It runs one refresh at a
 * time. A burst of changes waits for one refresh. Refreshes read under the reader's own rules, so
 * the rules authorize what they send.
 */
export const watchChanges = <Topic extends ChangeTopic>({
  changes,
  source,
  alsoFollows = [],
  recheckEvery,
  refreshAtMostEvery,
  refresh,
  needsRefresh = () => true,
  onError,
}: {
  changes: ChangeFeed;
  source: ChangeSource<Topic>;
  /** `needsRefresh` isn't asked about their changes. */
  alsoFollows?: readonly ChangeSource[];
  /** For what changes without telling the feed. */
  recheckEvery?: Temporal.Duration;
  refreshAtMostEvery?: Temporal.Duration;
  /** `signal` aborts when the watch is disposed. */
  refresh: (signal: AbortSignal) => Promise<void>;
  /** Runs in order with refreshes, so it sees what the last one read. */
  needsRefresh?: (change: Changes[Topic]) => boolean;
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
  const minimumGap = refreshAtMostEvery?.total("milliseconds") ?? 0;
  let refreshQueued = false;
  let nextRefreshAt = 0;
  let delayedRefresh: ReturnType<typeof setTimeout> | undefined;
  const refreshInTurn = () => {
    serially(async () => {
      refreshQueued = false;
      nextRefreshAt = performance.now() + minimumGap;
      await refresh(disposed.signal);
    });
  };
  const queueRefresh = () => {
    if (refreshQueued) return;
    refreshQueued = true;
    const wait = nextRefreshAt - performance.now();
    if (wait > 0) delayedRefresh = setTimeout(refreshInTurn, wait);
    else refreshInTurn();
  };

  queueRefresh();
  const subscription = new AsyncDisposableStack();
  if (recheckEvery) {
    const periodic = setInterval(queueRefresh, recheckEvery.total("milliseconds"));
    subscription.defer(() => {
      clearInterval(periodic);
    });
  }
  for (const followed of alsoFollows) {
    subscription.use(changes.subscribe(followed, { onOpen: queueRefresh, onChange: queueRefresh }));
  }
  subscription.use(
    changes.subscribe(source, {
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
    clearTimeout(delayedRefresh);
    await queue;
  });
  return subscription;
};

/** Follows a diorama's topic and its access. */
export const whileAccessible = <Topic extends ChangeTopic>(dioramaId: string, topic: Topic) => ({
  source: { subjectId: dioramaId, topic },
  alsoFollows: [{ subjectId: dioramaId, topic: "access" as const }],
  recheckEvery: accessRecheckInterval,
});
