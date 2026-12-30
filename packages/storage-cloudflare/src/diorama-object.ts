import { authorize, notFound } from "@diorama-server/core/auth/authorization";
import type { Principal } from "@diorama-server/core/auth/principal";
import type { Changes, ChangeTopic } from "@diorama-server/core/changes/change-feed";
import { createConcurrencyQueue } from "@diorama-server/core/concurrency";
import { queryLimits } from "@diorama-server/core/data/data-quotas";
import { accessAllowsData } from "@diorama-server/core/data/data-rules";
import type { DataStore } from "@diorama-server/core/data/data-store";
import { decideWrite } from "@diorama-server/core/data/data-write-policy";
import type { Query, WriteBatch } from "@diorama-server/protocol/data";
import { readDataRules } from "@diorama-server/storage-sqlite/access";
import { recordContributor } from "@diorama-server/storage-sqlite/contributors";
import { createD1Client } from "@diorama-server/storage-sqlite/d1";
import { countSearchedElements, selectQuery } from "@diorama-server/storage-sqlite/data-queries";
import {
  deleteOldWrites,
  preparePrivateAreaClear,
  readAuthorUsage,
  readDocument,
  readDocuments,
  readPrivateUsage,
  readRecentWrites,
  readUsage,
  upsertDocument,
  upsertUsage,
} from "@diorama-server/storage-sqlite/data-rows";
import {
  createDatabase,
  retryWhileStale,
  type Statement,
} from "@diorama-server/storage-sqlite/database";
import { pageData, pageDataWrites, pageDocuments } from "@diorama-server/storage-sqlite/schema";
import { DurableObject } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";

import { logger } from "./logger.ts";
import { answerer, answerWith } from "./operations.ts";
import { reserveGrowth, settleUsage } from "./org-ledger.ts";
import { notice, objectOperations, ping, pong } from "./wire.ts";

type Env = { DB: D1Database };

const now = "(cast(round(unixepoch('subsec') * 1000) as integer))";

/** `storage-sqlite`'s tables, without their references to D1's. */
const createTables = `
  CREATE TABLE page_data (diorama_id text PRIMARY KEY, seq integer NOT NULL, documents integer NOT NULL, bytes integer NOT NULL);
  CREATE TABLE page_data_writes (diorama_id text NOT NULL, seq integer NOT NULL, at integer DEFAULT ${now} NOT NULL, author_id text NOT NULL, writes integer NOT NULL, PRIMARY KEY (diorama_id, seq));
  CREATE TABLE page_documents (diorama_id text NOT NULL, path text NOT NULL, collection text NOT NULL, data text NOT NULL, version integer NOT NULL, bytes integer NOT NULL, created_by text NOT NULL, updated_by text NOT NULL, created_at integer DEFAULT ${now} NOT NULL, updated_at integer DEFAULT ${now} NOT NULL, PRIMARY KEY (diorama_id, path));
  CREATE INDEX page_documents_collection_path ON page_documents (diorama_id, collection, path);
  CREATE INDEX page_documents_updated_by_bytes ON page_documents (diorama_id, updated_by, bytes);
`;

const noData = {
  usage: { seq: 0, documents: 0, bytes: 0 },
  lastWrittenByAuthor: { documents: 0, bytes: 0 },
  recentWrites: { all: 0, author: 0 },
  current: new Map(),
};

/** About 1 s. A query can't be interrupted here, and the object answers nothing else meanwhile. */
const maxArrayElements = 4_000_000;

/** Those named after an org or a person only relay changes, and never have tables. */
export class Diorama extends DurableObject<Env> {
  /** Grows when access may have changed. A restart can reset it, because it also ends the writes in flight. */
  #epoch = 0;
  #hasTables: boolean;
  readonly #writes = createConcurrencyQueue(1);
  readonly #queriesPerPerson = createConcurrencyQueue(queryLimits.perPerson);
  readonly #recordedContributors = new Set<string>();
  protected readonly d1 = createDatabase(createD1Client(this.env.DB));
  protected readonly local = createDatabase({
    read: async (statement) => this.#exec(statement),
    batch: async (statements) =>
      this.ctx.storage.transactionSync(() => statements.map((statement) => this.#exec(statement))),
  });

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#hasTables =
      ctx.storage.sql.exec("select 1 from sqlite_master where name = 'page_data'").toArray()
        .length > 0;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(ping, pong));
  }

  #exec({ sql, params }: Statement): unknown[][] {
    return Array.from(this.ctx.storage.sql.exec(sql, ...params).raw());
  }

  /** Overridden in tests, to hold a write that has read its access. */
  protected async readAccess(dioramaId: string, principal: Principal) {
    return authorize(principal, "read", await readDataRules(this.d1, dioramaId, principal));
  }

  async #get(dioramaId: string, principal: Principal, path: string) {
    const access = await this.readAccess(dioramaId, principal);
    if (access.outcome !== "allowed" || !accessAllowsData(access, "read", path)) {
      return { outcome: "forbidden" as const };
    }
    if (!this.#hasTables) return { outcome: "read" as const, seq: 0, document: null };
    return { outcome: "read" as const, ...(await readDocument(this.local, dioramaId, path)) };
  }

  async #query(dioramaId: string, principal: Principal, query: Query, maxBytes: number) {
    return this.#queriesPerPerson.run(principal.id, async () => {
      const access = await this.readAccess(dioramaId, principal);
      if (access.outcome !== "allowed" || !accessAllowsData(access, "read", query.collection)) {
        return { outcome: "forbidden" as const };
      }
      if (!this.#hasTables) {
        return { outcome: "read" as const, seq: 0, documents: [], hasMore: false };
      }
      if ((await countSearchedElements(this.local, dioramaId, query)) > maxArrayElements) {
        throw new Error(`The query searches arrays with over ${maxArrayElements} elements`);
      }
      const read = await selectQuery({ db: this.local }, dioramaId, query, maxBytes);
      return { outcome: "read" as const, ...read };
    });
  }

  async #readUsage(dioramaId: string) {
    return this.#hasTables ? readUsage(this.local, dioramaId) : noData.usage;
  }

  async #readWriteState(dioramaId: string, authorId: string, batch: WriteBatch) {
    if (!this.#hasTables) return noData;
    const paths = batch.writes.map(({ path }) => path);
    const [usage, lastWrittenByAuthor, recentWrites, current] = await Promise.all([
      readUsage(this.local, dioramaId),
      readAuthorUsage(this.local, dioramaId, authorId),
      readRecentWrites(this.local, dioramaId, authorId),
      readDocuments(this.local, dioramaId, paths),
    ]);
    return { usage, lastWrittenByAuthor, recentWrites, current };
  }

  #storedSeq() {
    if (!this.#hasTables) return 0;
    const [row] = this.#exec(this.local.select({ seq: pageData.seq }).from(pageData).toSQL());
    return row?.[0] ?? 0;
  }

  /** Synchronous, so that nothing can run between the check and the commit. */
  #commitAt(
    { epoch, seq }: { epoch: number; seq: number },
    statements: Statement[],
  ): "committed" | "stale" {
    if (this.#epoch !== epoch || this.#storedSeq() !== seq) return "stale";
    this.ctx.storage.transactionSync(() => {
      if (!this.#hasTables) this.ctx.storage.sql.exec(createTables);
      for (const statement of statements) this.#exec(statement);
    });
    this.#hasTables = true;
    return "committed";
  }

  async #attemptWrite(
    dioramaId: string,
    principal: Principal,
    batch: WriteBatch,
  ): Promise<Awaited<ReturnType<DataStore["write"]>> | "stale"> {
    const epoch = this.#epoch;
    const authorId = principal.id;
    const access = await this.readAccess(dioramaId, principal);
    if (this.#epoch !== epoch) return "stale";
    if (access.outcome !== "allowed") return notFound;

    const {
      usage: before,
      lastWrittenByAuthor,
      recentWrites,
      current,
    } = await this.#readWriteState(dioramaId, authorId, batch);
    const { seq, ...usage } = before;
    const decision = decideWrite(access, batch, {
      recentWrites,
      current,
      usage,
      lastWrittenByAuthor,
      version: seq + 1,
      at: Temporal.Now.instant().round("millisecond"),
    });
    if (decision.outcome !== "apply") return decision;

    const { version, changes, usage: after } = decision;
    const grows = after.bytes > usage.bytes;
    if (grows) {
      const { orgId } = access.diorama;
      const reserved = await reserveGrowth(this.d1, { dioramaId, orgId, authorId }, after);
      if (reserved === "refused") {
        const { outcome } = await this.readAccess(dioramaId, principal);
        return outcome === "allowed" ? { outcome: "quota-exceeded" } : notFound;
      }
    } else if (!this.#recordedContributors.has(authorId)) {
      await recordContributor(this.d1, { dioramaId, userId: authorId, kind: "data" });
    }
    this.#recordedContributors.add(authorId);

    const { local } = this;
    const statements = [
      upsertUsage(local, dioramaId, { seq: version, ...after }),
      local
        .insert(pageDataWrites)
        .values({ dioramaId, seq: version, authorId, writes: batch.writes.length }),
      deleteOldWrites(local, dioramaId),
      ...changes.map(({ path, document }) =>
        document
          ? upsertDocument(local, dioramaId, document)
          : local
              .delete(pageDocuments)
              .where(and(eq(pageDocuments.dioramaId, dioramaId), eq(pageDocuments.path, path))),
      ),
    ].map((statement) => statement.toSQL());

    const committed = this.#commitAt({ epoch, seq }, statements);
    if (committed === "committed") {
      this.#broadcast({
        topic: "data",
        change: { seq: version, paths: changes.map(({ path }) => path) },
      });
    }
    const isCountedTooHigh = committed === "stale" ? grows : after.bytes < usage.bytes;
    if (isCountedTooHigh) await this.#lowerOrgUsage(dioramaId);
    return committed === "stale" ? "stale" : { outcome: "written", version };
  }

  async #lowerOrgUsage(dioramaId: string) {
    try {
      const { documents, bytes } = await this.#readUsage(dioramaId);
      await settleUsage(this.d1, dioramaId, { documents, bytes });
    } catch (error) {
      logger.error("Lowering an org's data usage failed. The next write corrects it", {
        dioramaId,
        error,
      });
    }
  }

  async #mayManageData(dioramaId: string, principal: Principal) {
    const access = await this.readAccess(dioramaId, principal);
    return (
      access.outcome === "allowed" &&
      authorize(principal, "manage_page_data", access.diorama).outcome === "allowed"
    );
  }

  async #listPrivateAreas(dioramaId: string, principal: Principal) {
    const isReadable = (await this.#mayManageData(dioramaId, principal)) && this.#hasTables;
    return { areas: isReadable ? await readPrivateUsage(this.local, dioramaId) : [] };
  }

  async #attemptClear(dioramaId: string, principal: Principal, userId: string) {
    const epoch = this.#epoch;
    const isAllowed = await this.#mayManageData(dioramaId, principal);
    if (this.#epoch !== epoch) return "stale";
    return isAllowed ? this.#clearAt(epoch, dioramaId, userId) : notFound;
  }

  async #clearAt(epoch: number, dioramaId: string, userId: string) {
    if (!this.#hasTables) return { outcome: "cleared" as const };
    const clear = await preparePrivateAreaClear(this.local, dioramaId, userId);
    if (clear.type === "empty") {
      await this.#lowerOrgUsage(dioramaId);
      return { outcome: "cleared" as const };
    }
    const { expectedSeq: seq } = clear;
    const statements = clear.statements.map((statement) => statement.toSQL());
    if (this.#commitAt({ epoch, seq }, statements) === "stale") return "stale" as const;
    this.#broadcast({ topic: "data", change: { seq: seq + 1, paths: null } });
    await this.#lowerOrgUsage(dioramaId);
    return { outcome: "cleared" as const };
  }

  async #clearPrivateArea(dioramaId: string, principal: Principal, userId: string) {
    return this.#writes.run("all", async () =>
      retryWhileStale(async () => this.#attemptClear(dioramaId, principal, userId)),
    );
  }

  async #erasePrivateArea(dioramaId: string, userId: string) {
    return this.#writes.run("all", async () =>
      retryWhileStale(async () => this.#clearAt(this.#epoch, dioramaId, userId)),
    );
  }

  async #write(dioramaId: string, principal: Principal, batch: WriteBatch) {
    return this.#writes.run("all", async () =>
      retryWhileStale(async () => this.#attemptWrite(dioramaId, principal, batch)),
    );
  }

  #broadcast<Topic extends ChangeTopic>(message: { topic: Topic; change: Changes[Topic] }) {
    const text = notice.encode(message);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(text);
      } catch {
        // Closing. The feed reads again when it reconnects.
      }
    }
  }

  #changed(topics: readonly ChangeTopic[]) {
    if (topics.includes("access") || topics.includes("versions")) this.#epoch += 1;
    for (const topic of new Set(topics)) {
      if (topic !== "data") this.#broadcast({ topic, change: {} });
    }
  }

  async #purge() {
    this.#epoch += 1;
    this.#hasTables = false;
    this.#recordedContributors.clear();
    for (const socket of this.ctx.getWebSockets()) socket.close(1000, "purged");
    await this.ctx.storage.deleteAll();
  }

  /** Without this handler, the closing handshake took 10 s (Miniflare 5.20261217). */
  // oxlint-disable-next-line class-methods-use-this -- the runtime calls it on the instance
  override webSocketClose(socket: WebSocket) {
    socket.close();
  }

  #openChanges() {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  #answerers(dioramaId: string) {
    const {
      get,
      query,
      write,
      listPrivateAreas,
      clearPrivateArea,
      erasePrivateArea,
      changed,
      purge,
    } = objectOperations;
    return [
      answerer(get, async ({ principal, path }) => this.#get(dioramaId, principal, path)),
      answerer(query, async ({ principal, query: wanted, maxBytes }) =>
        this.#query(dioramaId, principal, wanted, maxBytes),
      ),
      answerer(write, async ({ principal, batch }) => this.#write(dioramaId, principal, batch)),
      answerer(listPrivateAreas, async ({ principal }) =>
        this.#listPrivateAreas(dioramaId, principal),
      ),
      answerer(clearPrivateArea, async ({ principal, userId }) =>
        this.#clearPrivateArea(dioramaId, principal, userId),
      ),
      answerer(erasePrivateArea, async ({ userId }) => this.#erasePrivateArea(dioramaId, userId)),
      answerer(changed, async ({ topics }) => {
        this.#changed(topics);
        return null;
      }),
      answerer(purge, async () => {
        await this.#purge();
        return null;
      }),
    ];
  }

  override async fetch(request: Request): Promise<Response> {
    const name = new URL(request.url).pathname.slice(1);
    if (name === "changes") return this.#openChanges();
    const dioramaId = this.ctx.id.name;
    return dioramaId === undefined
      ? new Response(null, { status: 404 })
      : answerWith(this.#answerers(dioramaId), name, request);
  }
}
