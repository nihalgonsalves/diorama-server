import {
  type Filter,
  filterSchema,
  type Query,
  type Scalar,
  splitDataPath,
  type WriteBatch,
} from "@diorama-server/protocol/data";
import {
  dataEndpoints,
  documentReadSchema,
  meSchema,
  type PageDocument,
  queryReadSchema,
  readFailedEvent,
  snapshotEvent,
  watchTargetParam,
  writeResultSchema,
} from "@diorama-server/protocol/data-api";
import type * as Api from "@diorama-server/protocol/runtime-api";

import {
  accessConfirmed,
  checkAccess,
  holdsRefusedWrite,
  writeRefused,
  writeSucceeded,
} from "./access.ts";

type Write = WriteBatch["writes"][number];

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
// `where` hands its arguments to `filterSchema` unchecked, so the public types must match it.
true satisfies Same<Api.FilterOperator, Filter["op"]>;
true satisfies Same<Api.Scalar, Scalar>;

class DataError extends Error implements Api.DataError {
  override readonly name = "DataError";
  readonly code: Api.DataErrorCode;
  readonly path: string | undefined;
  readonly currentVersion: number | null | undefined;

  constructor(
    code: Api.DataErrorCode,
    details: {
      path?: string | undefined;
      currentVersion?: number | null | undefined;
      reason?: string | undefined;
    } = {},
  ) {
    super([code, details.path, details.reason].filter(Boolean).join(": "));
    this.code = code;
    this.path = details.path;
    this.currentVersion = details.currentVersion;
  }
}

const idOf = (path: string) => splitDataPath(path).at(-1) ?? path;

const snapshotOf = (path: string, document: PageDocument | null): Api.DocumentSnapshot => ({
  path,
  id: idOf(path),
  exists: document !== null,
  data: document?.data ?? null,
  version: document?.version ?? null,
  createdBy: document?.createdBy ?? null,
  updatedBy: document?.updatedBy ?? null,
  createdAt: document?.createdAt ?? null,
  updatedAt: document?.updatedAt ?? null,
});

const querySnapshotOf = (documents: PageDocument[], hasMore: boolean): Api.QuerySnapshot => ({
  docs: documents.map((document) => snapshotOf(document.path, document)),
  size: documents.length,
  empty: documents.length === 0,
  hasMore,
});

const send = async (endpoint: string, body: unknown) => {
  const init: RequestInit =
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        };
  return fetch(endpoint, init)
    .catch(async () => {
      // A write that lost its response may have been applied, so only reads are sent again.
      if (endpoint === dataEndpoints.write) throw new DataError("unavailable");
      return fetch(endpoint, init);
    })
    .catch(() => {
      throw new DataError("unavailable");
    });
};

const parseAnswer = async <T>(
  response: Response,
  schema: { parse: (value: unknown) => T },
): Promise<T> => {
  if (response.status === 404) {
    void checkAccess();
    throw new DataError("unavailable");
  }
  if (response.status >= 500) throw new DataError("unavailable");
  if (response.status === 429) throw new DataError("rate-limited");
  if (!response.ok) throw new DataError("invalid");
  accessConfirmed();
  return schema.parse(await response.json());
};

const call = async <T>(endpoint: string, body: unknown, schema: { parse: (value: unknown) => T }) =>
  parseAnswer(await send(endpoint, body), schema);

let unfinishedWrites = 0;

export const hasUnsavedWrites = () => unfinishedWrites > 0 || holdsRefusedWrite();

const commit = async (writes: Write[]) => {
  unfinishedWrites++;
  const response = await send(dataEndpoints.write, { writes }).finally(() => {
    unfinishedWrites--;
  });
  if (response.status === 404) writeRefused();
  const result = await parseAnswer(response, writeResultSchema);
  if (result.outcome === "written") {
    writeSucceeded();
    return { version: result.version };
  }
  throw new DataError(result.outcome, {
    path: "path" in result ? result.path : undefined,
    currentVersion: "currentVersion" in result ? result.currentVersion : undefined,
  });
};

const maxFailedReadsInARow = 3;

type Outcome = { outcome: "read" | "forbidden" };
type ReadOf<Read extends Outcome> = Extract<Read, { outcome: "read"; seq: number }>;

const isRead = <Read extends Outcome>(read: Read): read is ReadOf<Read> => read.outcome === "read";

const reading = <Read extends Outcome, Snapshot>({
  target,
  body,
  schema,
  snapshot,
}: {
  target: { path: string } | { query: Query };
  body: unknown;
  schema: { parse: (value: unknown) => Read };
  snapshot: (read: ReadOf<Read>) => Snapshot;
}): Api.Readable<Snapshot> => {
  const [endpoint, path] =
    "path" in target
      ? [dataEndpoints.get, target.path]
      : [dataEndpoints.query, target.query.collection];
  return {
    get: async () => {
      const read = await call(endpoint, body, schema);
      if (!isRead(read)) throw new DataError("forbidden", { path });
      return snapshot(read);
    },

    onSnapshot: (next, onError) => {
      const url = new URL(dataEndpoints.watch, window.location.origin);
      url.searchParams.set(watchTargetParam, JSON.stringify(target));
      const source = new EventSource(url);
      let seq: number | undefined;
      let failedReads = 0;
      const fail = (error: DataError) => {
        source.close();
        onError?.(error);
      };
      source.addEventListener(snapshotEvent, (event) => {
        let read: Read;
        try {
          read = schema.parse(JSON.parse(String(event.data)));
        } catch {
          fail(new DataError("invalid", { path }));
          return;
        }
        if (!isRead(read)) {
          fail(new DataError("forbidden", { path }));
          return;
        }
        failedReads = 0;
        if (read.seq === seq) return;
        seq = read.seq;
        next(snapshot(read));
      });
      source.addEventListener(readFailedEvent, () => {
        failedReads += 1;
        if (failedReads === maxFailedReadsInARow) fail(new DataError("unavailable", { path }));
      });
      // The browser reconnects by itself and is sent a fresh snapshot; it stops once refused.
      source.addEventListener("error", () => {
        if (source.readyState !== EventSource.CLOSED) return;
        void checkAccess();
        fail(new DataError("unavailable", { path }));
      });
      return () => {
        source.close();
      };
    },
  };
};

type IfVersion = { ifVersion: number };

const writesTo = (path: string) => ({
  set: (data: Api.DocumentData, { ifVersion }: { ifVersion: number | null }): Write => ({
    op: "set",
    path,
    data,
    ifVersion,
  }),
  update: (data: Api.DocumentData, { ifVersion }: IfVersion): Write => ({
    op: "update",
    path,
    data,
    ifVersion,
  }),
  delete: ({ ifVersion }: IfVersion): Write => ({ op: "delete", path, ifVersion }),
});

const documentRef = (path: string): Api.DocumentReference => {
  const writes = writesTo(path);
  return {
    path,
    id: idOf(path),
    ...reading({
      target: { path },
      body: { path },
      schema: documentReadSchema,
      snapshot: (read) => snapshotOf(path, read.document),
    }),
    set: async (data, options) => commit([writes.set(data, options)]),
    update: async (fields, options) => commit([writes.update(fields, options)]),
    delete: async (options) => commit([writes.delete(options)]),
  };
};

const queryRef = (query: Query): Api.Query => ({
  where: (field, op, value) => {
    const filter = filterSchema.safeParse({ field, op, value });
    if (!filter.success) {
      throw new DataError("invalid", {
        path: query.collection,
        reason: filter.error.issues[0]?.message,
      });
    }
    return queryRef({ ...query, where: [...(query.where ?? []), filter.data] });
  },
  orderBy: (field, direction = "asc") =>
    queryRef({ ...query, orderBy: [...(query.orderBy ?? []), { field, direction }] }),
  limit: (limit) => queryRef({ ...query, limit }),
  ...reading({
    target: { query },
    body: query,
    schema: queryReadSchema,
    snapshot: (read) => querySnapshotOf(read.documents, read.hasMore),
  }),
});

const collectionRef = (path: string): Api.CollectionReference => ({
  ...queryRef({ collection: path }),
  path,
  id: idOf(path),
  doc: (id = crypto.randomUUID()) => documentRef(`${path}/${id}`),
});

const batch = (): Api.WriteBatch => {
  const writes: Write[] = [];
  const builder: Api.WriteBatch = {
    set: (ref, data, options) => {
      writes.push(writesTo(ref.path).set(data, options));
      return builder;
    },
    update: (ref, fields, options) => {
      writes.push(writesTo(ref.path).update(fields, options));
      return builder;
    },
    delete: (ref, options) => {
      writes.push(writesTo(ref.path).delete(options));
      return builder;
    },
    commit: async () => commit(writes),
  };
  return builder;
};

export const connectData = async (): Promise<Api.DataClient | null> => {
  const response = await send(dataEndpoints.me, undefined);
  if (response.status === 404) return null;
  const user = await parseAnswer(response, meSchema);
  return { user, doc: documentRef, collection: collectionRef, batch };
};
