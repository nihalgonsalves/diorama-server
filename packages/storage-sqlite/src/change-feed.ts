import type {
  ChangeFeed,
  ChangeTopic,
  DioramaChanges,
} from "@diorama-server/core/changes/change-feed";
import { getLogger } from "@logtape/logtape";
import { asc, gt, max } from "drizzle-orm";
import * as z from "zod/mini";

import type { Database } from "./database.ts";
import { changes } from "./schema.ts";

const logger = getLogger(["diorama", "storage"]);

const pollInterval = Temporal.Duration.from({ milliseconds: 100 });
const retryDelay = Temporal.Duration.from({ seconds: 1 });

const changeSchemas: { [Topic in ChangeTopic]: z.ZodMiniType<DioramaChanges[Topic]> } = {
  data: z.object({ seq: z.int(), paths: z.nullable(z.array(z.string())) }),
  comments: z.record(z.string(), z.never()),
  versions: z.record(z.string(), z.never()),
  access: z.record(z.string(), z.never()),
};

type Listener = { onChange: (change: unknown) => void; onOpen: () => void };

type Polling = { stop: () => void; ended: Promise<void>; isOpen: () => boolean };

const wait = async (duration: Temporal.Duration, signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const wake = () => {
    resolve(undefined);
  };
  const timer = setTimeout(wake, duration.total("milliseconds"));
  signal.addEventListener("abort", wake);
  await promise;
  clearTimeout(timer);
  signal.removeEventListener("abort", wake);
};

/** SQLite can't notify other processes, so this polls. */
export const createSqliteChangeFeed = (db: Database): ChangeFeed => {
  const listeners = new Map<string, Set<Listener>>();
  let polling: Polling | undefined;

  const startPolling = (): Polling => {
    const stopped = new AbortController();
    let position: number | undefined;

    const openAt = (last: number) => {
      position = last;
      for (const set of listeners.values()) for (const listener of set) listener.onOpen();
    };

    const poll = async () => {
      if (position === undefined) {
        const [newest] = await db.select({ id: max(changes.id) }).from(changes);
        if (!stopped.signal.aborted) openAt(newest?.id ?? 0);
        return;
      }
      const rows = await db
        .select()
        .from(changes)
        .where(gt(changes.id, position))
        .orderBy(asc(changes.id));
      const [first] = rows;
      const last = rows.at(-1);
      if (!first || !last || stopped.signal.aborted) return;
      // A gap means missed changes, because old ones are deleted.
      if (first.id > position + 1) {
        openAt(last.id);
        return;
      }
      position = last.id;
      for (const { dioramaId, topic, change } of rows) {
        for (const listener of listeners.get(`${topic} ${dioramaId}`) ?? []) {
          listener.onChange(change);
        }
      }
    };

    const pollUntilStopped = async () => {
      let isFailing = false;
      while (!stopped.signal.aborted) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- one read at a time
          await poll();
          isFailing = false;
        } catch (error) {
          if (!isFailing) logger.error("Reading live updates failed, retrying", { error });
          isFailing = true;
        }
        // oxlint-disable-next-line no-await-in-loop -- waits before the next read
        await wait(isFailing ? retryDelay : pollInterval, stopped.signal);
      }
    };

    return {
      stop: () => {
        stopped.abort();
      },
      ended: pollUntilStopped(),
      isOpen: () => position !== undefined,
    };
  };

  return {
    subscribe: (dioramaId, topic, listener) => {
      const key = `${topic} ${dioramaId}`;
      const set = listeners.get(key) ?? new Set();
      const schema = changeSchemas[topic];
      const entry: Listener = {
        onOpen: listener.onOpen,
        onChange: (change) => {
          const parsed = schema.safeParse(change);
          if (parsed.success) listener.onChange(parsed.data);
        },
      };
      listeners.set(key, set.add(entry));
      polling ??= startPolling();
      if (polling.isOpen()) entry.onOpen();
      return {
        [Symbol.asyncDispose]: async () => {
          if (!set.delete(entry)) return;
          if (set.size === 0) listeners.delete(key);
          if (listeners.size > 0) return;
          const last = polling;
          polling = undefined;
          last?.stop();
          await last?.ended;
        },
      };
    },
  };
};
