import type { ChangeFeed } from "@diorama-server/core/changes/change-feed";
import { watchChanges } from "@diorama-server/core/changes/watch";
import { createConcurrencyQueue } from "@diorama-server/core/concurrency";
import type { ContentReader } from "@diorama-server/core/content/content-access";
import { type DataAccess, dataReaderOf } from "@diorama-server/core/data/data-rules";
import type { DataStore } from "@diorama-server/core/data/data-store";
import { type DataSnapshot, watchData } from "@diorama-server/core/data/data-watch";
import { pageDocument } from "@diorama-server/core/data/data-writes";
import { holdUntilSent } from "@diorama-server/core/hold-until-sent";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { querySchema, writeBatchSchema } from "@diorama-server/protocol/data";
import {
  type meSchema,
  dataEndpoints,
  getRequestSchema,
  readFailedEvent,
  snapshotEvent,
  watchTargetParam,
  watchTargetSchema,
} from "@diorama-server/protocol/data-api";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { defineMiddleware } from "hono/handler";
import type * as z from "zod/mini";

import type { DioramaHostEnv } from "./app.ts";
import { streamLatest } from "./event-stream.ts";
import { isSameOrigin } from "./fetch-metadata.ts";
import type { IssuedGrant } from "./grant-cookie.ts";
import { createGrantLimiter, type GrantLimiter } from "./grant-limiter.ts";
import { notFound, refuseHead } from "./serve.ts";

const maxBodyBytes = 4 * 1024 * 1024;

const maxOpenRequests = { perPerson: 500, perDiorama: 300 };
/** Each can hold a whole body or answer in memory. */
const maxRunningRequests = { perPerson: 20, perDiorama: 10 };

const maxTargetLength = 8 * 1024;

const onWire = (read: DataSnapshot) => {
  if (read.outcome !== "read") return read;
  return "document" in read
    ? { ...read, document: read.document && pageDocument(read.document) }
    : { ...read, documents: read.documents.map(pageDocument) };
};

const readerAndRules = (access: DataAccess) =>
  JSON.stringify([dataReaderOf(access), access.diorama.dataRules]);

const sameAccess = (a: DataAccess, b: DataAccess) => readerAndRules(a) === readerAndRules(b);

const watchTargetJson = jsonCodec(watchTargetSchema);

const invalid = (c: Context) => c.text("Invalid request", 400);

/**
 * Page data on the diorama's own host. Only the page itself may call it: a grant cookie on a
 * same-origin request, re-resolved each time, so access ends as it does for files.
 */
export const addDataRoutes = (
  host: Hono<DioramaHostEnv>,
  {
    reader,
    data,
    changes,
    openStreams,
    grantFor,
  }: {
    reader: ContentReader;
    data: DataStore;
    changes: ChangeFeed;
    openStreams: GrantLimiter;
    grantFor: (c: Context<DioramaHostEnv>) => Promise<IssuedGrant | undefined>;
  },
) => {
  const accessOf = async (c: Context<DioramaHostEnv>) => {
    c.header("cache-control", "no-store");
    if (!isSameOrigin(c)) return undefined;
    const grant = await grantFor(c);
    const access = grant && (await reader.dataAccess(grant, c.env));
    return access && { grant, access };
  };

  const openRequests = createGrantLimiter(maxOpenRequests);
  const runningPerPerson = createConcurrencyQueue(maxRunningRequests.perPerson);
  const runningPerDiorama = createConcurrencyQueue(maxRunningRequests.perDiorama);

  const limit = bodyLimit({
    maxSize: maxBodyBytes,
    onError: (c) => c.text(`A request may hold at most ${maxBodyBytes} bytes.`, 413),
  });

  const limitRequests = defineMiddleware<DioramaHostEnv>(async (c, next) => {
    const allowed = await accessOf(c);
    if (!allowed) return notFound(c);
    const { grant } = allowed;
    const { signal } = c.req.raw;
    await using holding = new AsyncDisposableStack();
    const slot = holding.use(await openRequests.acquire(grant));
    if (slot.outcome === "at-capacity") return c.text("Too many open requests", 429);
    holding.use(await runningPerDiorama.acquire(`${grant.userId}:${grant.dioramaId}`, signal));
    holding.use(await runningPerPerson.acquire(grant.userId, signal));
    await next();
    c.res = holdUntilSent(c.res, holding.move(), signal);
    return undefined;
  });

  const post = <T>(
    path: string,
    schema: z.ZodMiniType<T>,
    answer: (access: DataAccess, body: T, signal: AbortSignal) => Promise<{ outcome: string }>,
  ) => {
    const bodyJson = jsonCodec(schema);
    host.post(path, limitRequests, limit, async (c) => {
      const body = bodyJson.safeParse(await c.req.text());
      // Checked again, because access can end during the wait for a turn or a slow body.
      const allowed = await accessOf(c);
      if (!allowed) return notFound(c);
      if (!body.success) return invalid(c);
      const answered = await answer(allowed.access, body.data, c.req.raw.signal);
      return answered.outcome === "not-found" ? notFound(c) : c.json(answered);
    });
  };

  post(dataEndpoints.get, getRequestSchema, async (access, { path }) =>
    onWire(await data.get(access, path)),
  );
  post(dataEndpoints.query, querySchema, async (access, query, signal) =>
    onWire(await data.query(access, query, { signal })),
  );
  post(dataEndpoints.write, writeBatchSchema, async (access, batch) => data.write(access, batch));

  host.get(dataEndpoints.me, async (c) => {
    const allowed = await accessOf(c);
    if (!allowed) return notFound(c);
    const { userId, role } = dataReaderOf(allowed.access);
    const name = await data.readerName(allowed.access);
    return c.json({ id: userId, name, role } satisfies z.infer<typeof meSchema>);
  });

  host.get(dataEndpoints.watch, async (c) => {
    const headRefused = refuseHead(c);
    if (headRefused) return headRefused;
    const allowed = await accessOf(c);
    if (!allowed) return notFound(c);
    const targetText = c.req.query(watchTargetParam) ?? "";
    const target =
      targetText.length > maxTargetLength ? undefined : watchTargetJson.safeParse(targetText).data;
    if (!target) return invalid(c);
    const { grant, access } = allowed;

    return streamLatest<DataSnapshot>(
      c,
      openStreams,
      grant,
      ({ send, end, fail }) => {
        const confirmAccess = async () => {
          const current = await reader.dataAccess(grant, c.env);
          return current && sameAccess(current, access) ? "current" : "changed";
        };
        const watching = watchData({ store: data, changes }, access, target, {
          confirmAccess,
          onAccessChanged: end,
          onSnapshot: send,
          onError: fail,
        });
        // A new version can change the rules, and the diorama's owner can end access.
        const rechecking = watchChanges({
          changes,
          dioramaId: c.env.dioramaId,
          topic: "versions",
          refresh: async () => {
            if ((await confirmAccess()) === "changed") end();
          },
          followsAccess: true,
          onError: fail,
        });
        const stopping = new AsyncDisposableStack();
        stopping.use(watching);
        stopping.use(rechecking);
        return stopping;
      },
      async (stream, snapshot) => {
        await stream.writeSSE({ event: snapshotEvent, data: JSON.stringify(onWire(snapshot)) });
        return snapshot.outcome !== "forbidden";
      },
      async (stream) =>
        stream.writeSSE({ event: readFailedEvent, data: JSON.stringify("unavailable") }),
    );
  });
};
