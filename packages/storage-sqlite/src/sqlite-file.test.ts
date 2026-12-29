import workerThreads from "node:worker_threads";

import { accessTo, publishTestPage, signInTestMember } from "@diorama-server/core/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { authorizeContent } from "./content-authorizer.ts";
import { orgs } from "./schema.ts";
import { openSqliteFile } from "./sqlite-file.ts";
import { createSqliteStores } from "./stores.ts";
import { createMigratedFile } from "./test-storage.ts";

let file: string;
const closing = new AsyncDisposableStack();

const open = (options?: Parameters<typeof openSqliteFile>[1]) => {
  const opened = openSqliteFile(file, options);
  closing.defer(opened.close);
  return { ...opened, stores: createSqliteStores(opened.db, opened) };
};

const publish = async ({ db, stores }: ReturnType<typeof open>) => {
  const orgId = crypto.randomUUID();
  await db.insert(orgs).values({ id: orgId, slug: orgId, name: "Test" });
  const owner = await signInTestMember(stores, orgId, { subject: crypto.randomUUID() });
  const diorama = await publishTestPage(stores, owner);
  return { owner, diorama, data: accessTo(owner, "read", { ...diorama, dataRules: [] }) };
};

beforeAll(async () => {
  file = await createMigratedFile(closing);
});

afterAll(async () => closing.disposeAsync());

it("loses no update when two connections write the same document", async () => {
  const [one, other] = [open(), open()];
  const { data } = await publish(one);
  await one.stores.data.write(data, {
    writes: [{ op: "set", path: "counts/a", data: { n: 0 }, ifVersion: null }],
  });
  const increment = async (connected: typeof one): Promise<void> => {
    const read = await connected.stores.data.get(data, "counts/a");
    if (read.outcome !== "read" || !read.document) throw new Error("No document");
    const { version, data: count } = read.document;
    const written = await connected.stores.data.write(data, {
      writes: [
        { op: "set", path: "counts/a", data: { n: Number(count["n"]) + 1 }, ifVersion: version },
      ],
    });
    if (written.outcome === "conflict") await increment(connected);
  };
  await Promise.all(Array.from({ length: 20 }, async (_, n) => increment(n % 2 ? one : other)));
  await expect(one.stores.data.get(data, "counts/a")).resolves.toMatchObject({
    document: { data: { n: 20 } },
  });
});

it("counts comments that arrive together towards the limit", async () => {
  const app = open();
  const { stores } = app;
  const { owner, diorama } = await publish(app);
  const results = await Promise.all(
    Array.from({ length: 20 }, async () =>
      stores.comments.create(
        accessTo(owner, "comment", diorama),
        {
          versionId: diorama.currentVersion.id,
          threadId: undefined,
          agent: undefined,
          viaApp: undefined,
          body: "Hi",
          anchor: undefined,
        },
        { count: 5, since: Temporal.Now.instant().subtract({ minutes: 1 }) },
      ),
    ),
  );
  expect(results.filter(({ outcome }) => outcome === "created")).toHaveLength(5);
});

it("ends a query that takes too long, and answers others meanwhile", async () => {
  const { db, queries } = open({ queryTimeout: Temporal.Duration.from({ seconds: 1 }) });
  const endless = queries.db.run(
    sql`with recursive numbers(n) as (select 1 union all select n + 1 from numbers where ${queries.isInTime}) select max(n) from numbers`,
  );
  await expect(db.run(sql`select 1`)).resolves.toBeDefined();
  await expect(queries.db.run(sql`select 1`)).resolves.toBeDefined();
  await expect(endless).rejects.toMatchObject({ cause: { message: "The query took too long" } });
  await expect(queries.db.run(sql`select 1`)).resolves.toBeDefined();
});

it("applies the time limit to page data queries", async () => {
  const app = open({ queryTimeout: Temporal.Duration.from({ seconds: 0 }) });
  const { data } = await publish(app);
  await app.stores.data.write(data, {
    writes: [{ op: "set", path: "notes/a", data: { n: 0 }, ifVersion: null }],
  });
  await expect(app.stores.data.query(data, { collection: "notes" })).rejects.toMatchObject({
    cause: { message: "The query took too long" },
  });
});

it("applies the time limit inside one large document", async () => {
  const app = open({ queryTimeout: Temporal.Duration.from({ milliseconds: 200 }) });
  const { data } = await publish(app);
  await app.stores.data.write(data, {
    writes: [
      { op: "set", path: "notes/a", data: { tags: Array(30_000).fill(0) }, ifVersion: null },
    ],
  });
  const value = "x".repeat(4_000_000);
  await expect(
    app.stores.data.query(data, {
      collection: "notes",
      where: [{ field: "tags", op: "array-contains", value }],
    }),
  ).rejects.toMatchObject({ cause: { message: "The query took too long" } });
});

it("fails only the query if its worker can't start", async () => {
  const { db, queries } = open();
  const { Worker } = workerThreads;
  const start = vi
    .spyOn(workerThreads, "Worker")
    .mockImplementation(function startBroken(_file, options) {
      return new Worker("throw new Error('Broken')", { ...options, eval: true });
    });
  await expect(queries.db.run(sql`select 1`)).rejects.toThrow("Failed query");
  start.mockRestore();
  await expect(db.run(sql`select 1`)).resolves.toBeDefined();
  await expect(queries.db.run(sql`select 1`)).resolves.toBeDefined();
});

it("the content server can't use up or replace the numbers of changes", async () => {
  const app = open();
  await publish(app);
  const content = open({ authorizer: authorizeContent });
  const insert = (id: string, conflict = "") => {
    content.connection.exec(
      `insert ${conflict} into changes (id, diorama_id, topic, change) values (${id}, 'x', 'data', '{}')`,
    );
  };
  insert("null");
  expect(() => {
    insert("9223372036854775807");
  }).toThrow("numbered in order");
  expect(() => {
    insert("(select max(id) from changes)", "or replace");
  }).toThrow("never replaced");
});
