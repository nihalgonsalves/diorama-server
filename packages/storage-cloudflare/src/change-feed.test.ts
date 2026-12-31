import { setTimeout as sleep } from "node:timers/promises";

import type { ChangeTopic } from "@diorama-server/core/changes/change-feed";
import { type DataSnapshot, watchData } from "@diorama-server/core/data/data-watch";
import {
  accessTo,
  createTestOrg,
  personOwner,
  personWith,
  publishTestPage,
  shareDiorama,
  signInTestMember,
} from "@diorama-server/core/testing";
import { useStarted } from "@diorama-server/storage-sqlite/test-storage";
import { expect, it, onTestFinished, vi } from "vitest";

import { createDioramaObjects } from "./diorama-objects.ts";
import { createCloudflareTestStorage, startStorage } from "./test-storage.ts";

const worker = useStarted(startStorage);
const storage = useStarted(async () => createCloudflareTestStorage(worker()));

const setup = async () => {
  const orgId = await createTestOrg(storage());
  const signIn = async () => signInTestMember(storage(), orgId, { subject: crypto.randomUUID() });
  const [owner, bob] = await Promise.all([signIn(), signIn()]);
  const { id: dioramaId } = await publishTestPage(storage(), owner);
  const facts = { id: dioramaId, orgId, owner: personOwner(owner), dataRules: [] };
  const access = accessTo(owner, "read", facts);
  const write = async (n: number) =>
    storage().data.write(access, {
      writes: [{ op: "set", path: `tasks/${n}`, data: { n }, ifVersion: null }],
    });
  return { dioramaId, owner, bob, access, write };
};

const listen = async (subjectId: string, topic: ChangeTopic) => {
  const heard: unknown[] = [];
  let opened = 0;
  const subscription = storage().changes.subscribe(
    { subjectId, topic },
    {
      onChange: (change) => heard.push(change),
      onOpen: () => (opened += 1),
    },
  );
  onTestFinished(async () => subscription[Symbol.asyncDispose]());
  await vi.waitFor(() => {
    expect(opened).toBe(1);
  });
  return { heard, timesOpened: () => opened };
};

const watchTasks = ({ access }: Awaited<ReturnType<typeof setup>>) => {
  const seqs: number[] = [];
  const errors: unknown[] = [];
  let last: DataSnapshot | undefined;
  const watching = watchData(
    { store: storage().data, changes: storage().changes },
    access,
    { query: { collection: "tasks" } },
    {
      confirmAccess: async () => "current",
      onAccessChanged: () => undefined,
      onSnapshot: (snapshot) => {
        last = snapshot;
        if (snapshot.outcome === "read") seqs.push(snapshot.seq);
      },
      onError: (error) => errors.push(error),
    },
  );
  onTestFinished(async () => watching[Symbol.asyncDispose]());
  return { seqs, errors, last: () => last };
};

it("keeps its socket and hears changes while the object hibernates", async () => {
  const { dioramaId, write } = await setup();
  const { heard, timesOpened } = await listen(dioramaId, "data");
  const before = await worker().askTestDiorama(dioramaId, "instance");
  await worker().miniflare.unsafeEvictDurableObject("storage", "TestDiorama", {
    name: dioramaId,
    webSockets: "hibernate",
  });
  await write(1);
  await vi.waitFor(() => {
    expect(heard).toStrictEqual([{ seq: 1, paths: ["tasks/1"] }]);
  });
  await expect(worker().askTestDiorama(dioramaId, "instance")).resolves.not.toBe(before);
  expect(timesOpened()).toBe(1);
});

it("lets an idle object leave memory, even while a client pings it", async () => {
  const { dioramaId, write } = await setup();
  const before = await worker().askTestDiorama(dioramaId, "instance");
  const socket = await createDioramaObjects(worker().bindings.DIORAMAS).openChanges(dioramaId);
  const messages: string[] = [];
  socket.addEventListener("message", ({ data }) => messages.push(String(data)));
  const pings = 15;
  for (let sent = 0; sent < pings; sent += 1) {
    socket.send("ping");
    await sleep(1000);
  }
  expect(messages).toStrictEqual(Array.from({ length: pings }, () => "pong"));
  await write(1);
  await vi.waitFor(() => {
    expect(messages).toHaveLength(pings + 1);
  });
  await expect(worker().askTestDiorama(dioramaId, "instance")).resolves.not.toBe(before);
  socket.close();
});

it("hears of sharing", async () => {
  const { dioramaId, owner, bob } = await setup();
  const access = await listen(dioramaId, "access");
  await shareDiorama(storage(), owner, dioramaId, [personWith("viewer", bob)]);
  await vi.waitFor(() => {
    expect(access.heard).toStrictEqual([{}]);
  });
});

it("a watch loses and repeats nothing when the object crashes", async () => {
  const context = await setup();
  const { dioramaId, write } = context;
  const { seqs, last } = watchTasks(context);
  let written = 0;
  for (let round = 0; round < 5; round += 1) {
    for (let index = 0; index < 5; index += 1) {
      const { outcome } = await write(written);
      expect(outcome).toBe("written");
      written += 1;
    }
    await worker().crash(dioramaId);
  }
  await vi.waitFor(
    () => {
      expect(last()).toMatchObject({ seq: written, documents: { length: written } });
    },
    { timeout: 10_000 },
  );
  await sleep(300);
  expect(seqs).toStrictEqual([...new Set(seqs)].toSorted((one, other) => one - other));
});
