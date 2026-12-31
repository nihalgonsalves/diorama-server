import { dataQuotas } from "@diorama-server/core/data/data-quotas";
import type { DataAccess, DataRules } from "@diorama-server/core/data/data-rules";
import type { DataStore } from "@diorama-server/core/data/data-store";
import {
  type DataSnapshot,
  type DataTarget,
  watchData,
} from "@diorama-server/core/data/data-watch";
import { pageDocument } from "@diorama-server/core/data/data-writes";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import {
  accessTo,
  createTestOrg,
  createTestServices,
  nextMillisecond,
  personOwner,
  personWith,
  publishTestPage,
  shareDiorama,
  signInTestMember,
} from "@diorama-server/core/testing";
import { typeId } from "@diorama-server/core/type-ids";
import {
  dataLimits,
  type DocumentData,
  documentDataSchema,
  type Filter,
  type Query,
  type WriteBatch,
} from "@diorama-server/protocol/data";
import { expect, inject, it, vi } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const batch = (writes: WriteBatch["writes"]): WriteBatch => ({ writes });

const setup = async (rules: DataRules = []) => {
  const orgId = await createTestOrg(storage());
  const signIn = async () => signInTestMember(storage(), orgId, { subject: crypto.randomUUID() });
  const [dioramaOwner, commenter] = await Promise.all([signIn(), signIn()]);
  const { id: dioramaId } = await publishTestPage(storage(), dioramaOwner, rules);
  await shareDiorama(storage(), dioramaOwner, dioramaId, [personWith("commenter", commenter)]);
  const diorama = { id: dioramaId, orgId, owner: personOwner(dioramaOwner), dataRules: rules };
  const owner: DataAccess = accessTo(dioramaOwner, "read", diorama);
  const bob: DataAccess = accessTo(commenter, "read", diorama, ["commenter"]);
  const store = storage().data;
  const changes = storage().changes;
  const add = async (path: string, data: DocumentData = {}) =>
    store.write(owner, batch([{ op: "set", path, data, ifVersion: null }]));
  return { store, changes, dioramaId, owner, bob, add };
};

it("writes batches at one version each, and refuses a stale one whole", async () => {
  const { store, owner } = await setup();

  await expect(
    store.write(
      owner,
      batch([
        { op: "set", path: "tasks/a", data: { title: "Buy milk" }, ifVersion: null },
        { op: "set", path: "tasks/b", data: { title: "Call Bob" }, ifVersion: null },
      ]),
    ),
  ).resolves.toStrictEqual({ outcome: "written", version: 1 });
  await expect(
    store.write(
      owner,
      batch([
        { op: "update", path: "tasks/b", data: { done: true }, ifVersion: 1 },
        { op: "delete", path: "tasks/a", ifVersion: 2 },
      ]),
    ),
  ).resolves.toStrictEqual({ outcome: "conflict", path: "tasks/a", currentVersion: 1 });

  await expect(store.get(owner, "tasks/b")).resolves.toStrictEqual({
    outcome: "read",
    seq: 1,
    document: {
      path: "tasks/b",
      data: { title: "Call Bob" },
      version: 1,
      bytes: 55,
      createdBy: { id: owner.principal.id, name: null },
      updatedBy: { id: owner.principal.id, name: null },
      createdAt: expect.any(Temporal.Instant) as unknown,
      updatedAt: expect.any(Temporal.Instant) as unknown,
    },
  });
});

it("applies the rules of the diorama's current version", async () => {
  const { store, dioramaId, bob } = await setup();
  const ownPath = `votes/${typeId("usr", bob.principal.id)}`;
  const own = batch([{ op: "set", path: ownPath, data: { choice: 1 }, ifVersion: null }]);

  await expect(store.write(bob, own)).resolves.toStrictEqual({
    outcome: "forbidden",
    path: ownPath,
  });
  const dataRules: DataRules = [
    { path: "votes", read: "viewer", write: "owner" },
    { path: "votes/{self}", write: "commenter" },
  ];
  const bobWithRules = accessTo(bob.principal, "read", { ...bob.diorama, dataRules }, [
    "commenter",
  ]);
  await expect(store.write(bobWithRules, own)).resolves.toStrictEqual({
    outcome: "forbidden",
    path: ownPath,
  });
  await storage().rows.update("dioramaVersions", { dioramaId }, { dataRules });
  await expect(store.write(bobWithRules, own)).resolves.toMatchObject({ outcome: "written" });
  await expect(
    store.write(
      bobWithRules,
      batch([{ op: "set", path: "votes/alice", data: {}, ifVersion: null }]),
    ),
  ).resolves.toStrictEqual({ outcome: "forbidden", path: "votes/alice" });
  await expect(store.query(bobWithRules, { collection: "votes" })).resolves.toMatchObject({
    outcome: "read",
    documents: [{ path: ownPath }],
  });
  await expect(store.query(bobWithRules, { collection: "tasks" })).resolves.toStrictEqual({
    outcome: "forbidden",
  });
  await storage().rows.update("dioramaVersions", { dioramaId }, { dataRules: [] });
  await expect(store.query(bobWithRules, { collection: "votes" })).resolves.toStrictEqual({
    outcome: "forbidden",
  });
});

const authorNames = async (store: DataStore, access: DataAccess, query: Query) => {
  const read = await store.query(access, query);
  if (read.outcome !== "read") return read;
  return read.documents.map(({ createdBy, updatedBy }) => [createdBy.name, updatedBy.name]);
};

it("names the authors of what was read, as they are named now", async () => {
  const { owner, bob } = await setup([{ path: "notes", read: "viewer", write: "commenter" }]);
  const store = storage().contentServer.data;
  const rename = async ({ principal }: DataAccess, name: string | null) =>
    storage().rows.update("users", { id: principal.id }, { name });
  await rename(owner, "Alice");
  await rename(bob, "Bob");
  await store.write(owner, batch([{ op: "set", path: "notes/a", data: {}, ifVersion: null }]));
  await store.write(bob, batch([{ op: "update", path: "notes/a", data: {}, ifVersion: 1 }]));
  await store.write(bob, batch([{ op: "set", path: "notes/b", data: {}, ifVersion: null }]));

  const notes = { collection: "notes" };
  await expect(store.get(bob, "notes/a")).resolves.toMatchObject({
    document: {
      createdBy: { id: owner.principal.id, name: "Alice" },
      updatedBy: { id: bob.principal.id, name: "Bob" },
    },
  });
  await expect(authorNames(store, bob, notes)).resolves.toStrictEqual([
    ["Alice", "Bob"],
    ["Bob", "Bob"],
  ]);
  await expect(store.readerName(bob)).resolves.toBe("Bob");

  await rename(bob, "  Robert\n\u202E\u200B  Smith ");
  await expect(authorNames(store, owner, notes)).resolves.toStrictEqual([
    ["Alice", "Robert Smith"],
    ["Robert Smith", "Robert Smith"],
  ]);
  await rename(bob, "x".repeat(100));
  await expect(store.readerName(bob)).resolves.toBe("x".repeat(80));

  await storage().rows.update("users", { id: bob.principal.id }, { email: "bob@example.com" });
  for (const unnamed of [null, "", " \u200B\u2066 "]) {
    await rename(bob, unnamed);
    await expect(store.readerName(bob)).resolves.toBeNull();
    await expect(authorNames(store, owner, notes)).resolves.toStrictEqual([
      ["Alice", null],
      [null, null],
    ]);
  }

  await rename(bob, "Bob");
  await storage().rows.delete("users", { id: bob.principal.id });
  await expect(store.get(owner, "notes/a")).resolves.toMatchObject({
    document: {
      createdBy: { name: "Alice" },
      updatedBy: { id: bob.principal.id, name: null },
    },
  });
});

const queriedPaths = async (store: DataStore, access: DataAccess, query: Query) => {
  const read = await store.query(access, query);
  return read.outcome === "read" ? read.documents.map(({ path }) => path) : read;
};

const setAll = (documents: Record<string, DocumentData>) =>
  batch(
    Object.entries(documents).map(([path, data]) => ({
      op: "set" as const,
      path,
      data,
      ifVersion: null,
    })),
  );

it("filters a collection's own documents by type and value, leaving out missing fields", async () => {
  const { store, owner } = await setup();
  await store.write(
    owner,
    setAll({
      "items/a": { rank: 1, tags: ["home", 2] },
      "items/b": { rank: "1", tags: "home" },
      "items/c": { rank: true, tags: [["home"]] },
      "items/d": { rank: 1.5 },
      "items/e": { rank: null },
      "items/f": { rank: "Z" },
      "items/g": { rank: "a" },
      "items/h": {},
      "items/a/parts/p": { rank: 1 },
      "other/a": { rank: 1 },
    }),
  );
  const matching = async (...where: NonNullable<Query["where"]>) =>
    queriedPaths(store, owner, { collection: "items", where });

  await expect(matching()).resolves.toHaveLength(8);
  await expect(matching({ field: "rank", op: "==", value: 1 })).resolves.toStrictEqual(["items/a"]);
  await expect(matching({ field: "rank", op: "==", value: null })).resolves.toStrictEqual([
    "items/e",
  ]);
  await expect(matching({ field: "rank", op: "!=", value: 1 })).resolves.toStrictEqual(
    ["b", "c", "d", "e", "f", "g"].map((id) => `items/${id}`),
  );
  await expect(matching({ field: "rank", op: "in", value: ["1", null] })).resolves.toStrictEqual([
    "items/b",
    "items/e",
  ]);
  await expect(matching({ field: "rank", op: ">=", value: 1 })).resolves.toStrictEqual([
    "items/a",
    "items/d",
  ]);
  await expect(matching({ field: "rank", op: "<", value: "a" })).resolves.toStrictEqual([
    "items/b",
    "items/f",
  ]);
  await expect(
    matching({ field: "tags", op: "array-contains", value: "home" }),
  ).resolves.toStrictEqual(["items/a"]);
  await expect(
    matching({ field: "rank", op: ">", value: 0 }, { field: "tags", op: "!=", value: 0 }),
  ).resolves.toStrictEqual(["items/a"]);
});

it("orders by type, then value, then the next field, then path", async () => {
  const { store, owner } = await setup();
  await store.write(
    owner,
    setAll({
      "items/a": { rank: { x: 2 } },
      "items/b": { rank: { x: 1 } },
      "items/c": { rank: [1] },
      "items/d": { rank: "a" },
      "items/e": { rank: "Z" },
      "items/f": { rank: 10 },
      "items/g": { rank: 9 },
      "items/h": { rank: true },
      "items/i": { rank: false },
      "items/j": { rank: null },
      "items/k": {},
      "pairs/a": { x: 1, y: 1 },
      "pairs/b": { x: 1, y: 2 },
      "pairs/c": { x: 0, y: 0 },
    }),
  );
  await expect(
    queriedPaths(store, owner, {
      collection: "items",
      orderBy: [{ field: "rank", direction: "asc" }],
    }),
  ).resolves.toStrictEqual(
    ["j", "i", "h", "g", "f", "e", "d", "c", "a", "b"].map((id) => `items/${id}`),
  );
  await expect(
    queriedPaths(store, owner, {
      collection: "pairs",
      orderBy: [
        { field: "x", direction: "desc" },
        { field: "y", direction: "desc" },
      ],
    }),
  ).resolves.toStrictEqual(["pairs/b", "pairs/a", "pairs/c"]);
});

it("says when a query leaves out matching documents, over its limit or 4 MiB", async () => {
  const { store, owner } = await setup();
  const text = "x".repeat(60 * 1024);
  for (const half of ["a", "b"]) {
    await store.write(
      owner,
      setAll(
        Object.fromEntries(
          Array.from({ length: 40 }, (_, index) => [
            `large/${half}${String(index).padStart(2, "0")}`,
            { text },
          ]),
        ),
      ),
    );
  }
  await store.write(owner, setAll({ "small/a": {}, "small/b": {}, "small/c": {} }));

  await expect(store.query(owner, { collection: "small", limit: 2 })).resolves.toMatchObject({
    documents: [{ path: "small/a" }, { path: "small/b" }],
    hasMore: true,
  });
  await expect(store.query(owner, { collection: "small", limit: 3 })).resolves.toMatchObject({
    documents: { length: 3 },
    hasMore: false,
  });
  const large = await store.query(owner, { collection: "large" });
  if (large.outcome !== "read") throw new Error("The owner can read it");
  expect(large.hasMore).toBe(true);
  expect(large.documents.length).toBeGreaterThan(60);
  expect(large.documents.length).toBeLessThan(80);
  await expect(
    store.query(owner, { collection: "large" }, { maxBytes: 128 * 1024 }),
  ).resolves.toMatchObject({ documents: { length: 2 }, hasMore: true });
});

const documentAt = async (store: DataStore, access: DataAccess, path: string) => {
  const read = await store.get(access, path);
  if (read.outcome !== "read" || !read.document) throw new Error(`No document at ${path}`);
  return read.document;
};

it("gives a batch's documents one time, an update a new updatedAt only, and a recreated document both", async () => {
  const { owner } = await setup();
  const store = storage().contentServer.data;
  const paths = ["tasks/a", "tasks/b"];
  await store.write(
    owner,
    batch(paths.map((path) => ({ op: "set" as const, path, data: {}, ifVersion: null }))),
  );
  const [a, b] = await Promise.all(paths.map(async (path) => documentAt(store, owner, path)));
  if (!a || !b) throw new Error("Both were written");
  expect(a.updatedAt).toStrictEqual(a.createdAt);
  expect([b.createdAt, b.updatedAt]).toStrictEqual([a.createdAt, a.createdAt]);

  await nextMillisecond();
  await store.write(
    owner,
    batch([
      { op: "update", path: "tasks/a", data: { createdAt: 0, $updatedAt: 0 }, ifVersion: 1 },
      { op: "set", path: "tasks/b", data: {}, ifVersion: 1 },
    ]),
  );
  for (const path of paths) {
    const { createdAt, updatedAt } = await documentAt(store, owner, path);
    expect(createdAt).toStrictEqual(a.createdAt);
    expect(Temporal.Instant.compare(updatedAt, a.createdAt)).toBe(1);
  }

  await store.write(owner, batch([{ op: "delete", path: "tasks/a", ifVersion: 2 }]));
  await store.write(owner, batch([{ op: "set", path: "tasks/a", data: {}, ifVersion: null }]));
  const recreated = await documentAt(store, owner, "tasks/a");
  expect(Temporal.Instant.compare(recreated.createdAt, a.createdAt)).toBe(1);
  expect(recreated.updatedAt).toStrictEqual(recreated.createdAt);
});

it("sorts and filters on times, with ties by path", async () => {
  const { store, owner, add } = await setup();
  await add("log/c");
  await nextMillisecond();
  await store.write(
    owner,
    batch(
      ["log/b", "log/a"].map((path) => ({ op: "set" as const, path, data: {}, ifVersion: null })),
    ),
  );
  await nextMillisecond();
  await store.write(owner, batch([{ op: "update", path: "log/c", data: {}, ifVersion: 1 }]));
  const { createdAt } = pageDocument(await documentAt(store, owner, "log/a"));
  const paths = async (query: Omit<Query, "collection">) =>
    queriedPaths(store, owner, { collection: "log", ...query });

  await expect(
    paths({ orderBy: [{ field: "$createdAt", direction: "desc" }], limit: 2 }),
  ).resolves.toStrictEqual(["log/a", "log/b"]);
  await expect(
    paths({ orderBy: [{ field: "$updatedAt", direction: "desc" }] }),
  ).resolves.toStrictEqual(["log/c", "log/a", "log/b"]);
  await expect(
    paths({ where: [{ field: "$createdAt", op: "==", value: createdAt }] }),
  ).resolves.toStrictEqual(["log/a", "log/b"]);
  await expect(
    paths({ where: [{ field: "$createdAt", op: "in", value: [createdAt] }], limit: 1 }),
  ).resolves.toStrictEqual(["log/a"]);
  await expect(
    paths({ where: [{ field: "$updatedAt", op: ">", value: createdAt }] }),
  ).resolves.toStrictEqual(["log/c"]);
});

const fifty = () =>
  batch(
    Array.from({ length: 50 }, () => ({
      op: "set" as const,
      path: `log/${crypto.randomUUID()}`,
      data: {},
      ifVersion: null,
    })),
  );

it("limits writes per minute, giving each author a share", async () => {
  const { store, owner, bob } = await setup([{ path: "log", read: "viewer", write: "commenter" }]);
  for (let index = 0; index < 6; index += 1) {
    await expect(store.write(owner, fifty())).resolves.toMatchObject({
      outcome: "written",
    });
  }
  await expect(store.write(owner, fifty())).resolves.toStrictEqual({
    outcome: "rate-limited",
  });
  await expect(store.write(bob, fifty())).resolves.toMatchObject({
    outcome: "written",
  });
});

const set = (path: string, data: DocumentData = {}, ifVersion: number | null = null) =>
  batch([{ op: "set", path, data, ifVersion }]);

const privatePath = ({ principal }: DataAccess, id: string) =>
  `data/users/${typeId("usr", principal.id)}/${id}`;

it("limits what one person last wrote, but not an owner or manager", async () => {
  const { store, dioramaId, owner, bob } = await setup([{ path: "tasks", write: "commenter" }]);
  const large = { text: "x".repeat(65_000) };
  const fitting = Math.floor(dataQuotas.perPerson.maxBytes / 65_536);
  const paths = ["tasks/shared", ...Array.from({ length: fitting - 1 }, (_, n) => `tasks/${n}`)];
  const writes = paths.map((path) => ({ op: "set" as const, path, data: large, ifVersion: null }));
  for (let start = 0; start < writes.length; start += dataLimits.maxWritesPerBatch) {
    const part = batch(writes.slice(start, start + dataLimits.maxWritesPerBatch));
    await expect(store.write(bob, part)).resolves.toMatchObject({ outcome: "written" });
  }

  const another = set(privatePath(bob, "another"), large);
  await expect(store.write(bob, another)).resolves.toStrictEqual({ outcome: "quota-exceeded" });
  await expect(store.write(owner, set("tasks/owners", large))).resolves.toMatchObject({
    outcome: "written",
  });
  await expect(store.write(bob, set("tasks/0", { text: "" }, 1))).resolves.toMatchObject({
    outcome: "written",
  });
  await expect(store.write(bob, another)).resolves.toMatchObject({ outcome: "written" });

  const more = set(privatePath(bob, "more"), large);
  await expect(store.write(bob, more)).resolves.toStrictEqual({ outcome: "quota-exceeded" });
  await store.write(owner, set("tasks/shared", large, 1));
  await expect(store.write(bob, more)).resolves.toMatchObject({ outcome: "written" });

  const { orgId } = owner.diorama;
  const spaceId = crypto.randomUUID();
  await storage().rows.insert("spaces", { id: spaceId, orgId, name: "Docs", audience: "everyone" });
  await storage().rows.update("dioramas", { id: dioramaId }, { ownerId: null, spaceId });
  const manager = accessTo(bob.principal, "read", owner.diorama, ["manager"]);
  for (const name of ["managers", "too"]) {
    await expect(store.write(manager, set(`tasks/${name}`, large))).resolves.toMatchObject({
      outcome: "written",
    });
  }
});

it("clears one person's private area, and tells subscribers", async ({ onTestFinished }) => {
  const { store, changes, dioramaId, owner, bob, add } = await setup([
    { path: "tasks", write: "commenter" },
  ]);
  const manage = accessTo(owner.principal, "manage_page_data", owner.diorama);
  await add(privatePath(owner, "mine"));
  await store.write(bob, set(privatePath(bob, "one")));
  await store.write(bob, set(privatePath(bob, "one/notes/two")));
  await store.write(bob, set("tasks/bobs"));

  const areas = await store.listPrivateAreas(manage);
  expect(areas).toStrictEqual([
    {
      userId: bob.principal.id,
      name: undefined,
      email: undefined,
      documents: 2,
      bytes: expect.any(Number) as unknown,
    },
    expect.objectContaining({ userId: owner.principal.id, documents: 1 }),
  ]);
  const [before] = await storage().rows.find("pageData", { dioramaId });

  const heard: { seq: number; paths: readonly string[] | null }[] = [];
  const opened = Promise.withResolvers<undefined>();
  const subscription = changes.subscribe(
    { subjectId: dioramaId, topic: "data" },
    {
      onChange: (change) => heard.push(change),
      onOpen: () => {
        opened.resolve(undefined);
      },
    },
  );
  onTestFinished(async () => subscription[Symbol.asyncDispose]());
  await opened.promise;

  const clear = async () => store.clearPrivateArea(manage, bob.principal.id);
  await expect(clear()).resolves.toStrictEqual({ outcome: "cleared" });
  await expect(clear()).resolves.toStrictEqual({ outcome: "cleared" });
  await vi.waitFor(() => {
    expect(heard).toStrictEqual([{ seq: 5, paths: null }]);
  });

  await expect(store.get(bob, privatePath(bob, "one/notes/two"))).resolves.toStrictEqual({
    outcome: "read",
    seq: 5,
    document: null,
  });
  await expect(store.listPrivateAreas(manage)).resolves.toMatchObject([
    { userId: owner.principal.id, documents: 1 },
  ]);
  await expect(store.get(owner, "tasks/bobs")).resolves.toMatchObject({ document: { version: 4 } });
  const [after] = await storage().rows.find("pageData", { dioramaId });
  expect(after?.["documents"]).toBe(2);
  expect(after?.["bytes"]).toBe(Number(before?.["bytes"]) - Number(areas[0]?.bytes));
});

it("erases one person's private area in a deleted diorama that they can't open", async () => {
  const { store, dioramaId, owner, bob, add } = await setup([
    { path: "tasks", write: "commenter" },
  ]);
  await add(privatePath(owner, "mine"));
  await store.write(bob, set(privatePath(bob, "one")));
  await store.write(bob, set("tasks/bobs"));
  const sharing = createTestServices(storage()).sharingFor(bob.principal);
  await sharing.leave(dioramaId);
  const ownDioramas = createTestServices(storage()).dioramasFor(owner.principal);
  await ownDioramas.delete(dioramaId);

  await store.erasePrivateAreaForAccountDeletion(dioramaId, bob.principal.id);
  await store.erasePrivateAreaForAccountDeletion(dioramaId, bob.principal.id);

  await ownDioramas.restore(dioramaId);
  const manage = accessTo(owner.principal, "manage_page_data", owner.diorama);
  await expect(store.listPrivateAreas(manage)).resolves.toMatchObject([
    { userId: owner.principal.id, documents: 1 },
  ]);
  await expect(store.get(owner, "tasks/bobs")).resolves.toMatchObject({ document: { version: 3 } });
  await expect(storage().rows.find("pageData", { dioramaId })).resolves.toMatchObject([
    { documents: 2 },
  ]);
});

it("counts exactly what is left when a private area is cleared during writes", async () => {
  const { store, dioramaId, owner, bob } = await setup();
  const manage = accessTo(owner.principal, "manage_page_data", owner.diorama);
  const write = async (_: unknown, index: number) =>
    store.write(bob, set(privatePath(bob, String(index))));
  await Promise.all([
    ...Array.from({ length: 10 }, write),
    store.clearPrivateArea(manage, bob.principal.id),
    store.clearPrivateArea(manage, bob.principal.id),
  ]);

  const [left] = await store.listPrivateAreas(manage);
  const [counted] = await storage().rows.find("pageData", { dioramaId });
  expect(counted).toMatchObject({ documents: left?.documents ?? 0, bytes: left?.bytes ?? 0 });
});

it("limits the data of a personal org's dioramas together, on the content server too", async () => {
  const { owner } = await setup();
  const store = storage().contentServer.data;
  const { rows } = storage();
  const { orgId } = owner.diorama;
  const other = crypto.randomUUID();
  await rows.insert("dioramas", {
    id: other,
    orgId,
    ownerId: owner.principal.id,
    currentVersionId: crypto.randomUUID(),
    deletedAt: Temporal.Now.instant(),
  });
  await rows.insert("pageData", { dioramaId: other, bytes: personalOrgLimits.maxDataBytes });
  const write = async (path: string, data: DocumentData, ifVersion: number | null) =>
    store.write(owner, batch([{ op: "set", path, data, ifVersion }]));

  await expect(write("tasks/a", { title: "In a team" }, null)).resolves.toStrictEqual({
    outcome: "written",
    version: 1,
  });
  await rows.update("orgs", { id: orgId }, { kind: "personal" });
  await expect(write("tasks/b", {}, null)).resolves.toStrictEqual({ outcome: "quota-exceeded" });
  await expect(write("tasks/a", { title: "Less" }, 1)).resolves.toStrictEqual({
    outcome: "written",
    version: 2,
  });
  await expect(
    store.write(owner, batch([{ op: "delete", path: "tasks/a", ifVersion: 2 }])),
  ).resolves.toStrictEqual({ outcome: "written", version: 3 });
});

it("concurrent writes to a personal org's dioramas can't all fit in the same space", async () => {
  const { owner } = await setup();
  const { rows } = storage();
  const { diorama, principal } = owner;
  const { orgId } = diorama;
  await rows.update("orgs", { id: orgId }, { kind: "personal" });
  const addDiorama = async () => (await publishTestPage(storage(), principal)).id;
  const content = "x".repeat(1000);
  await rows.insert("pageData", {
    dioramaId: await addDiorama(),
    bytes: personalOrgLimits.maxDataBytes - 1500,
  });
  const ids = await Promise.all(Array.from({ length: 6 }, addDiorama));

  const store = storage().contentServer.data;
  const results = await Promise.all(
    ids.map(async (id) =>
      store.write(
        accessTo(principal, "read", { ...diorama, id, dataRules: [] }),
        batch([{ op: "set", path: "tasks/a", data: { content }, ifVersion: null }]),
      ),
    ),
  );
  expect(results.map(({ outcome }) => outcome).toSorted()).toStrictEqual([
    ...Array.from({ length: 5 }, () => "quota-exceeded"),
    "written",
  ]);
});

/** Durable Objects delete page data on a purge, not with the diorama's row: see `races.test.ts`. */
it.skipIf(inject("storage") === "durable-object")("goes with its diorama", async () => {
  const { dioramaId, add } = await setup();
  await add("tasks/a");
  await storage().rows.delete("dioramas", { id: dioramaId });
  await expect(storage().rows.find("pageDocuments", { dioramaId })).resolves.toStrictEqual([]);
  await expect(storage().rows.find("pageData", { dioramaId })).resolves.toStrictEqual([]);
});

it("tells subscribers of every write to their diorama, once it commits", async ({
  onTestFinished,
}) => {
  const { store, changes, dioramaId, owner } = await setup();
  const other = await setup();
  const heard: { seq: number; paths: readonly string[] | null }[] = [];
  const opened = Promise.withResolvers<undefined>();
  const subscription = changes.subscribe(
    { subjectId: dioramaId, topic: "data" },
    {
      onChange: (change) => heard.push(change),
      onOpen: () => {
        opened.resolve(undefined);
      },
    },
  );
  onTestFinished(async () => subscription[Symbol.asyncDispose]());
  await opened.promise;

  await store.write(
    owner,
    batch([
      { op: "set", path: "notes/n", data: { text: "a" }, ifVersion: null },
      { op: "set", path: "drafts/d", data: {}, ifVersion: null },
    ]),
  );
  await other.add("notes/x");
  await store.write(owner, batch([{ op: "set", path: "notes/stale", data: {}, ifVersion: 7 }]));
  await store.write(
    owner,
    batch(
      Array.from({ length: 200 }, (_, index) => ({
        op: "set" as const,
        path: `log/${String(index)}-${"x".repeat(40)}`,
        data: {},
        ifVersion: null,
      })),
    ),
  );
  await vi.waitFor(() => {
    expect(heard.map(({ seq }) => seq)).toStrictEqual([1, 2]);
  });
  expect(heard[0]?.paths).toStrictEqual(["notes/n", "drafts/d"]);
});

it("watches a document or a query, reading again after a write touches it", async ({
  onTestFinished,
}) => {
  const { store, changes, add, owner } = await setup();
  const snapshots: DataSnapshot[] = [];
  const watch = (target: DataTarget) => {
    const watching = watchData({ store, changes }, owner, target, {
      confirmAccess: async () => "current",
      onAccessChanged: () => undefined,
      onSnapshot: (snapshot) => snapshots.push(snapshot),
      onError: (error) => {
        throw error;
      },
    });
    onTestFinished(async () => watching[Symbol.asyncDispose]());
  };

  watch({ query: { collection: "tasks", orderBy: [{ field: "n", direction: "asc" }] } });
  await vi.waitFor(() => {
    expect(snapshots).toStrictEqual([{ outcome: "read", seq: 0, documents: [], hasMore: false }]);
  });
  await add("tasks/b", { n: 2 });
  await vi.waitFor(() => {
    expect(snapshots).toHaveLength(2);
  });
  await add("other/x");
  await add("tasks/a", { n: 1 });
  await vi.waitFor(() => {
    expect(
      snapshots.map((snapshot) =>
        snapshot.outcome === "read" && "documents" in snapshot
          ? snapshot.documents.map(({ path }) => path)
          : snapshot,
      ),
    ).toStrictEqual([[], ["tasks/b"], ["tasks/a", "tasks/b"]]);
  });

  snapshots.length = 0;
  watch({ path: "tasks/a" });
  await vi.waitFor(() => {
    expect(snapshots).toMatchObject([{ outcome: "read", seq: 3, document: { data: { n: 1 } } }]);
  });
  await store.write(owner, batch([{ op: "delete", path: "tasks/a", ifVersion: 3 }]));
  await vi.waitFor(() => {
    expect(snapshots).toContainEqual({ outcome: "read", seq: 4, document: null });
  });
});

it("a watch sends nothing that it read after its access ended", async ({ onTestFinished }) => {
  const { store, changes, add, owner } = await setup();
  const heard: (DataSnapshot | "access changed")[] = [];
  let hasAccess = true;
  const watching = watchData(
    { store, changes },
    owner,
    { path: "tasks/a" },
    {
      confirmAccess: async () => (hasAccess ? "current" : "changed"),
      onAccessChanged: () => heard.push("access changed"),
      onSnapshot: (snapshot) => heard.push(snapshot),
      onError: (error) => {
        throw error;
      },
    },
  );
  onTestFinished(async () => watching[Symbol.asyncDispose]());
  const before = { outcome: "read", seq: 0, document: null };
  await vi.waitFor(() => {
    expect(heard).toStrictEqual([before]);
  });

  hasAccess = false;
  await add("tasks/a", { n: 1 });
  await vi.waitFor(() => {
    expect(heard).toStrictEqual([before, "access changed"]);
  });
});

it("finds whole numbers too large to be exact", async () => {
  const { store, add, owner } = await setup();
  await add("numbers/large", { n: 2 ** 60 });
  const find = async (query: Omit<Query, "collection">) => {
    const read = await store.query(owner, { collection: "numbers", ...query });
    return read.outcome === "read" ? read.documents.length : read.outcome;
  };
  await expect(find({ where: [{ field: "n", op: "==", value: 2 ** 60 }] })).resolves.toBe(1);
  await expect(find({ where: [{ field: "n", op: "in", value: [2 ** 60] }] })).resolves.toBe(1);
  await expect(find({ where: [{ field: "n", op: "<=", value: 2 ** 60 }] })).resolves.toBe(1);
  await expect(find({ where: [{ field: "n", op: "!=", value: 2 ** 60 }] })).resolves.toBe(0);
});

it("closes a subscription while another one starts", async () => {
  const { changes, dioramaId } = await setup();
  const subscribe = async () => {
    const opened = Promise.withResolvers<undefined>();
    const subscription = changes.subscribe(
      { subjectId: dioramaId, topic: "data" },
      {
        onChange: () => undefined,
        onOpen: () => {
          opened.resolve(undefined);
        },
      },
    );
    await opened.promise;
    return subscription;
  };
  const first = await subscribe();
  const closing = first[Symbol.asyncDispose]();
  const second = await subscribe();
  await expect(closing).resolves.toBeUndefined();
  await second[Symbol.asyncDispose]();
});

it("answers a query with as many filters, values and orderings as allowed", async () => {
  const { store, add, owner } = await setup();
  await add("tasks/a", { n: 1, m: 1, o: 1 });
  const numbers = Array.from({ length: dataLimits.maxInValues }, (_, index) => index);
  const today = Temporal.Now.instant();
  const times = numbers.map((days) =>
    today.add({ hours: 24 * (days + 1) }).toString({ smallestUnit: "millisecond" }),
  );
  const count = async (filter: Filter) => {
    const read = await store.query(owner, {
      collection: "tasks",
      where: Array.from({ length: dataLimits.maxFilters }, () => filter),
      orderBy: ["n", "m", "o"].map((field) => ({ field, direction: "desc" })),
    });
    return read.outcome === "read" ? read.documents.length : read.outcome;
  };
  await expect(count({ field: "n", op: "in", value: numbers })).resolves.toBe(1);
  await expect(count({ field: "n", op: "!=", value: 2 })).resolves.toBe(1);
  await expect(count({ field: "$createdAt", op: "in", value: times })).resolves.toBe(0);
});

const nestedBy = (levels: number) => `${'{"a":'.repeat(levels)}1${"}".repeat(levels)}`;

const parseNestedBy = (levels: number) => jsonCodec(documentDataSchema).safeParse(nestedBy(levels));

it("sorts and filters beside the most deeply nested document allowed", async () => {
  const { store, add, owner } = await setup();
  const deepest = parseNestedBy(dataLimits.maxNesting);
  expect(parseNestedBy(dataLimits.maxNesting + 1).success).toBe(false);
  await add("tasks/deep", deepest.data);
  await add("tasks/b", { n: 1 });
  await expect(
    store.query(owner, {
      collection: "tasks",
      where: [{ field: "n", op: "==", value: 1 }],
      orderBy: [{ field: "n", direction: "asc" }],
    }),
  ).resolves.toMatchObject({ outcome: "read", documents: [{ path: "tasks/b" }] });
});
