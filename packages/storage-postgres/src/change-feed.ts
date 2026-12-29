import type {
  DioramaChanges,
  ChangeFeed,
  ChangeTopic,
} from "@diorama-server/core/changes/change-feed";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { getLogger } from "@logtape/logtape";
import { sql } from "drizzle-orm";
import type { PoolClient } from "pg";
import * as z from "zod/mini";

import type { Database, Transaction } from "./database.ts";

const logger = getLogger(["diorama", "storage"]);

const channel = "diorama_changes";

/** Postgres refuses payloads of this many bytes or more. */
const payloadLimitBytes = 8000;

const reconnectDelay = Temporal.Duration.from({ seconds: 1 });

const changeSchemas: { [Topic in ChangeTopic]: z.ZodMiniType<DioramaChanges[Topic]> } = {
  data: z.object({ seq: z.int(), paths: z.nullable(z.array(z.string())) }),
  comments: z.record(z.string(), z.never()),
  versions: z.record(z.string(), z.never()),
  access: z.record(z.string(), z.never()),
};

const shortened: {
  [Topic in ChangeTopic]: (change: DioramaChanges[Topic]) => DioramaChanges[Topic];
} = {
  data: (change) => ({ ...change, paths: null }),
  comments: (change) => change,
  versions: (change) => change,
  access: (change) => change,
};

const payloadJson = jsonCodec(
  z.object({
    dioramaId: z.string(),
    topic: z.enum(["data", "comments", "versions", "access"]),
    change: z.unknown(),
  }),
);

/** Any role may notify on the channel, so payloads that aren't ours are ignored. */
const decode = (text: string) => payloadJson.safeParse(text).data;

const encoder = new TextEncoder();

/** Sent with the change's transaction, so listeners hear of it only once it commits. */
export const notifyChange = async <Topic extends ChangeTopic>(
  tx: Transaction,
  dioramaId: string,
  topic: Topic,
  change: DioramaChanges[Topic],
) => {
  const encode = (sent: DioramaChanges[Topic]) =>
    payloadJson.encode({ dioramaId, topic, change: sent });
  const whole = encode(change);
  const payload =
    encoder.encode(whole).byteLength < payloadLimitBytes ? whole : encode(shortened[topic](change));
  await tx.execute(sql`SELECT pg_notify(${channel}, ${payload})`);
};

type Listener = { onChange: (change: unknown) => void; onOpen: () => void };

export const createPostgresChangeFeed = (db: Database): ChangeFeed => {
  const listeners = new Map<string, Set<Listener>>();
  let open = false;
  let failing = false;
  let holding: Promise<void> | undefined;
  let ended = Promise.withResolvers<"lost" | "idle">();
  let released = Promise.withResolvers<undefined>();

  const onNotification = ({ payload = "" }: { payload?: string | undefined }) => {
    const decoded = decode(payload);
    if (!decoded) return;
    for (const listener of listeners.get(`${decoded.topic} ${decoded.dioramaId}`) ?? []) {
      listener.onChange(decoded.change);
    }
  };

  const listenOnce = async () => {
    ended = Promise.withResolvers();
    released = Promise.withResolvers();
    const { resolve } = ended;
    let client: PoolClient | undefined;
    try {
      client = await db.$client.connect();
      client.on("notification", onNotification);
      client.on("error", () => {
        resolve("lost");
      });
      await client.query(`LISTEN ${channel}`);
      open = true;
      failing = false;
      for (const set of listeners.values()) for (const listener of set) listener.onOpen();
    } catch (error) {
      if (!failing) logger.error("Listening for live updates failed, retrying", { error });
      failing = true;
      resolve("lost");
    }
    const outcome = await ended.promise;
    open = false;
    // Destroyed rather than returned, so the pool never hands out a listening connection.
    client?.release(true);
    released.resolve(undefined);
    return outcome;
  };

  const hold = async () => {
    failing = false;
    while (listeners.size > 0 && !db.$client.ending) {
      // oxlint-disable-next-line no-await-in-loop -- one connection at a time
      if ((await listenOnce()) === "lost") {
        // oxlint-disable-next-line no-await-in-loop -- waits before reconnecting
        await new Promise((wake) => {
          setTimeout(wake, reconnectDelay.total("milliseconds"));
        });
      }
    }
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
      if (open) entry.onOpen();
      holding ??= hold().finally(() => {
        holding = undefined;
      });
      return {
        [Symbol.asyncDispose]: async () => {
          set.delete(entry);
          if (set.size === 0) listeners.delete(key);
          if (listeners.size > 0) return;
          ended.resolve("idle");
          await released.promise;
        },
      };
    },
  };
};
