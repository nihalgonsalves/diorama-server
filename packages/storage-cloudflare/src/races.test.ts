import type { DataAccess, DataRules } from "@diorama-server/core/data/data-rules";
import {
  accessTo,
  createTestOrg,
  personOwner,
  personWith,
  publishTestPage,
  shareDiorama,
  signInTestMember,
  type TestStorage,
} from "@diorama-server/core/testing";
import { createD1Client } from "@diorama-server/storage-sqlite/d1";
import { createDatabase } from "@diorama-server/storage-sqlite/database";
import { createSqliteStores } from "@diorama-server/storage-sqlite/stores";
import { useStarted } from "@diorama-server/storage-sqlite/test-storage";
import { expect, it, vi } from "vitest";

import { createCloudflareTestStorage, startStorage } from "./test-storage.ts";

const worker = useStarted(startStorage);
const storage = useStarted(async () => createCloudflareTestStorage(worker()));
/** Changes D1 without telling the objects, to show what the fence adds. */
const unfenced = useStarted(async () =>
  createSqliteStores(createDatabase(createD1Client(worker().bindings.DB))),
);

const openRules: DataRules = [{ path: "tasks", read: "viewer", write: "commenter" }];

const setup = async () => {
  const orgId = await createTestOrg(storage());
  const signIn = async () => signInTestMember(storage(), orgId, { subject: crypto.randomUUID() });
  const [owner, bob] = await Promise.all([signIn(), signIn()]);
  const diorama = await publishTestPage(storage(), owner, openRules);
  await shareDiorama(storage(), owner, diorama.id, [personWith("commenter", bob)]);
  const facts = { id: diorama.id, orgId, owner: personOwner(owner), dataRules: openRules };
  return {
    dioramaId: diorama.id,
    facts,
    owner,
    bob,
    ownerAccess: accessTo(owner, "read", facts),
    bobAccess: accessTo(bob, "read", facts, ["commenter"]),
  };
};
type Setup = Awaited<ReturnType<typeof setup>>;

const write = async (access: DataAccess, path = `tasks/${crypto.randomUUID()}`) =>
  storage().data.write(access, { writes: [{ op: "set", path, data: { n: 1 }, ifVersion: null }] });

const publishRules = async (
  { dioramas }: Pick<TestStorage, "dioramas">,
  { owner, facts }: Setup,
  dataRules: DataRules,
) => {
  const current = await storage().rows.find("dioramas", { id: facts.id });
  const published = await dioramas.publishVersion(accessTo(owner, "publish", facts), {
    baseVersionId: String(current[0]?.["currentVersionId"]),
    page: { title: undefined, description: undefined, thumbnailPath: undefined },
    dataRules,
    files: [{ path: "index.html", sha256: "0", size: 0, contentType: "text/html" }],
    resolves: undefined,
  });
  expect(published.outcome).toBe("published");
};

const changes = {
  "a removed role": async (stores: TestStorage, { owner, dioramaId }: Setup) =>
    shareDiorama(stores, owner, dioramaId, []),
  "a new version with stricter rules": async (stores: TestStorage, context: Setup) =>
    publishRules(stores, context, []),
  "a deletion": async ({ dioramas }: TestStorage, { owner, facts }: Setup) => {
    await dioramas.deleteDiorama(accessTo(owner, "delete", facts));
  },
};

const storedSeq = async ({ dioramaId }: Pick<Setup, "dioramaId">) =>
  Number(await worker().askTestDiorama(dioramaId, "seq"));

const untilHeld = async (dioramaId: string) =>
  vi.waitFor(async () => {
    await expect(worker().askTestDiorama(dioramaId, "held")).resolves.toBe("1");
  });

const heldWriteDuring = async (
  context: Pick<Setup, "dioramaId" | "bobAccess">,
  change: () => Promise<void>,
) => {
  const { dioramaId, bobAccess } = context;
  await worker().askTestDiorama(dioramaId, "hold");
  const writing = write(bobAccess, "tasks/late");
  await untilHeld(dioramaId);
  await change();
  await worker().askTestDiorama(dioramaId, "release");
  return writing;
};

it.each(Object.entries(changes))(
  "refuses a write that read its access before %s",
  async (_name, change) => {
    const context = await setup();
    const { outcome } = await heldWriteDuring(context, async () => change(storage(), context));
    expect(["not-found", "forbidden"]).toContain(outcome);
    await expect(storedSeq(context)).resolves.toBe(0);
  },
);

it.each(Object.entries(changes))(
  "without the fence, accepts a write that read its access before %s",
  async (_name, change) => {
    const context = await setup();
    const { outcome } = await heldWriteDuring(context, async () =>
      change({ ...storage(), ...unfenced() }, context),
    );
    expect(outcome).toBe("written");
  },
);

const setUpInSpace = async () => {
  const orgId = await createTestOrg(storage());
  const [admin, bob] = [
    await signInTestMember(storage(), orgId, { subject: "admin", orgRole: "admin" }),
    await signInTestMember(storage(), orgId, { subject: "bob", groups: ["design"] }),
  ];
  const [group] = await storage().rows.find("groups", { orgId });
  const spaceId = crypto.randomUUID();
  await storage().rows.insert("spaces", {
    id: spaceId,
    orgId,
    name: "Handbook",
    audience: "group",
    groupId: String(group?.["id"]),
  });
  await signInTestMember(storage(), orgId, { subject: "carol", groups: ["engineering"] });
  const [other] = await storage().rows.find("groups", { orgId, name: "engineering" });
  const audience = { type: "group", groupId: String(other?.["id"]) } as const;
  const { id: dioramaId } = await publishTestPage(storage(), bob, openRules);
  await storage().rows.update("dioramas", { id: dioramaId }, { ownerId: null, spaceId });
  const owner = { type: "space", spaceId } as const;
  return {
    dioramaId,
    bobAccess: accessTo(bob, "read", { id: dioramaId, orgId, owner, dataRules: openRules }, [
      "manager",
    ]),
    changeAudience: async ({ spaces }: Pick<TestStorage, "spaces">) =>
      expect(spaces.changeSpace(admin, { spaceId, audience })).resolves.toStrictEqual({
        outcome: "saved",
      }),
  };
};

it("refuses a write that read its access before a change of its space's audience", async () => {
  const context = await setUpInSpace();
  const { outcome } = await heldWriteDuring(context, async () => context.changeAudience(storage()));
  expect(outcome).toBe("not-found");
  await expect(storedSeq(context)).resolves.toBe(0);
});

it("without the fence, accepts a write that read its access before a change of its space's audience", async () => {
  const context = await setUpInSpace();
  const { outcome } = await heldWriteDuring(context, async () =>
    context.changeAudience(unfenced()),
  );
  expect(outcome).toBe("written");
});

it("refuses a write held across a purge, and keeps no data", async () => {
  const context = await setup();
  const { dioramaId, facts, owner, ownerAccess } = context;
  await write(ownerAccess);
  const { outcome } = await heldWriteDuring(context, async () => {
    await storage().dioramas.deleteDiorama(accessTo(owner, "delete", facts));
    const deleted = { ...facts, deletedAt: Temporal.Now.instant() };
    await expect(
      storage().dioramas.purgeDiorama(accessTo(owner, "purge", deleted)),
    ).resolves.toStrictEqual({ outcome: "purged" });
    await storage().dioramas.releaseStorage(dioramaId);
  });
  expect(outcome).toBe("not-found");
  await expect(worker().askTestDiorama(dioramaId, "rows")).resolves.toBe("[]");
});

const changeDuringWrites = async (change: (typeof changes)[keyof typeof changes]) => {
  const context = await setup();
  const stopping = new AbortController();
  let written = 0;
  const writers = Array.from({ length: 6 }, async () => {
    while (!stopping.signal.aborted) {
      const { outcome } = await write(context.bobAccess);
      if (outcome === "written") written += 1;
      else if (outcome === "rate-limited") return;
    }
  });
  await vi.waitFor(() => {
    expect(written).toBeGreaterThan(5);
  });
  await change(storage(), context);
  const seq = await storedSeq(context);
  await new Promise((wake) => setTimeout(wake, 50));
  stopping.abort();
  await Promise.all(writers);
  return { written, seq, laterSeq: await storedSeq(context) };
};

it.each(Object.entries(changes))(
  "commits nothing after %s was answered, while many writes race it",
  async (_name, change) => {
    for (let round = 0; round < 10; round += 1) {
      const { written, seq, laterSeq } = await changeDuringWrites(change);
      expect({ written, laterSeq }).toStrictEqual({ written: seq, laterSeq: seq });
    }
  },
);

const writeThroughCrashes = async () => {
  const { dioramaId, ownerAccess } = await setup();
  const crashes = 3;
  const answered: string[] = [];
  let failed = 0;
  const stopping = new AbortController();
  const writers = Array.from({ length: 6 }, async () => {
    while (!stopping.signal.aborted) {
      const path = `tasks/${crypto.randomUUID()}`;
      try {
        const { outcome } = await write(ownerAccess, path);
        if (outcome === "written") answered.push(path);
        else return;
      } catch {
        failed += 1;
      }
    }
  });
  try {
    for (let crash = 0; crash < crashes; crash += 1) {
      await new Promise((wake) => setTimeout(wake, 20));
      await worker().askTestDiorama(dioramaId, "hold");
      await untilHeld(dioramaId);
      await worker().crash(dioramaId);
    }
  } finally {
    stopping.abort();
    await Promise.all(writers);
  }

  const read = await storage().data.query(ownerAccess, { collection: "tasks" });
  if (read.outcome !== "read") throw new Error("The owner can read it");
  return { answered, failed, crashes, seq: read.seq, documents: read.documents };
};

it("keeps every write it answered when the object crashes, each once", async () => {
  for (let round = 0; round < 3; round += 1) {
    const { answered, failed, crashes, seq, documents } = await writeThroughCrashes();
    const stored = documents.map(({ path }) => path);
    expect(answered.length).toBeGreaterThan(0);
    expect(failed).toBeGreaterThanOrEqual(crashes);
    expect(answered.filter((path) => !stored.includes(path))).toStrictEqual([]);
    // A write with a lost answer can still be stored. Each stored write has its own change number.
    expect(new Set(documents.map(({ version }) => version)).size).toBe(stored.length);
    expect(seq).toBe(stored.length);
    expect(stored.length - answered.length).toBeLessThanOrEqual(failed);
  }
});

it("a crash ends a write that has read its access, and it never commits", async () => {
  const { dioramaId, ownerAccess } = await setup();
  await worker().askTestDiorama(dioramaId, "hold");
  const writing = write(ownerAccess, "tasks/held").then(
    () => "answered",
    () => "failed",
  );
  await untilHeld(dioramaId);
  await worker().crash(dioramaId);
  await expect(writing).resolves.toBe("failed");
  await expect(storedSeq({ dioramaId })).resolves.toBe(0);
});

it("refuses a query over more array elements than the object can search in time", async () => {
  const { ownerAccess } = await setup();
  const elements = 32_000;
  const add = async (count: number) => {
    const writes = Array.from({ length: count }, () => ({
      op: "set" as const,
      path: `tasks/${crypto.randomUUID()}`,
      data: { tags: Array.from({ length: elements }, () => 1) },
      ifVersion: null,
    }));
    await expect(storage().data.write(ownerAccess, { writes })).resolves.toMatchObject({
      outcome: "written",
    });
  };
  const search = async () =>
    storage().data.query(ownerAccess, {
      collection: "tasks",
      where: [{ field: "tags", op: "array-contains", value: 2 }],
    });
  await add(50);
  await add(50);
  await add(25);
  await expect(search()).resolves.toMatchObject({ outcome: "read", documents: [] });
  await add(1);
  await expect(search()).rejects.toThrow("Storage answered 500 to query");
});
