import type {
  ChangeFeed,
  Changes,
  ChangeSource,
  ChangeTopic,
} from "@diorama-server/core/changes/change-feed";
import { changeSchemas, changeTopicSchema } from "@diorama-server/core/changes/change-schemas";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { getLogger } from "@logtape/logtape";
import { inArray, sql } from "drizzle-orm";
import type { PoolClient } from "pg";
import * as z from "zod/mini";

import type { Database, Transaction } from "./database.ts";
import { dioramas, guestAccess } from "./schema.ts";

const logger = getLogger(["diorama", "storage"]);

const channel = "diorama_changes";

/** Postgres refuses payloads of this many bytes or more. */
const payloadLimitBytes = 8000;

const reconnectDelay = Temporal.Duration.from({ seconds: 1 });

const payloadJson = jsonCodec(
  z.object({
    subjectId: z.string(),
    topic: changeTopicSchema,
    change: z.unknown(),
  }),
);

/** Any role may notify on the channel, so payloads that aren't ours are ignored. */
const decode = (text: string) => payloadJson.safeParse(text).data;

const encoder = new TextEncoder();

/** Sent with the change's transaction, so listeners hear of it only once it commits. */
const notify = async (tx: Transaction, payloads: string[]) => {
  await tx.execute(
    sql`SELECT pg_notify(${channel}, payload) FROM unnest(${sql.param(payloads)}::text[]) AS sent (payload)`,
  );
};

export const notifyDataChange = async (
  tx: Transaction,
  dioramaId: string,
  change: Changes["data"],
) => {
  const encode = (sent: Changes["data"]) =>
    payloadJson.encode({ subjectId: dioramaId, topic: "data", change: sent });
  const whole = encode(change);
  const fits = encoder.encode(whole).byteLength < payloadLimitBytes;
  await notify(tx, [fits ? whole : encode({ ...change, paths: null })]);
};

type LookAgainSource = ChangeSource<Exclude<ChangeTopic, "data">>;

/** Postgres sends equal notifications of one transaction once, so sources can repeat. */
export const notifyChanges = async (tx: Transaction, sources: readonly LookAgainSource[]) => {
  if (sources.length === 0) return;
  await notify(
    tx,
    sources.map((source) => payloadJson.encode({ ...source, change: {} })),
  );
};

export const personLibraryOf = ({ userId }: { userId: string }): LookAgainSource => ({
  subjectId: userId,
  topic: "person-library",
});

export const accountOf = ({ userId }: { userId: string }): LookAgainSource => ({
  subjectId: userId,
  topic: "account",
});

/** A guest whose row is gone isn't among them. */
export const librariesWith = async (
  tx: Transaction,
  dioramaIds: string[],
): Promise<LookAgainSource[]> => {
  const inOrgs = await tx
    .selectDistinct({ orgId: dioramas.orgId })
    .from(dioramas)
    .where(inArray(dioramas.id, dioramaIds));
  const guests = await tx
    .selectDistinct({ userId: guestAccess.userId })
    .from(guestAccess)
    .where(inArray(guestAccess.dioramaId, dioramaIds));
  return [
    ...inOrgs.map(({ orgId }) => ({ subjectId: orgId, topic: "org-library" as const })),
    ...guests.map(personLibraryOf),
  ];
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
    for (const listener of listeners.get(`${decoded.topic} ${decoded.subjectId}`) ?? []) {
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
    subscribe: ({ subjectId, topic }, listener) => {
      const key = `${topic} ${subjectId}`;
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
