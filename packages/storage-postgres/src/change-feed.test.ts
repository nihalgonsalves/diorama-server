import { type DataSnapshot, watchData } from "@diorama-server/core/data/data-watch";
import {
  accessTo,
  createTestOrg,
  publishTestPage,
  signInTestMember,
} from "@diorama-server/core/testing";
import { expect, it, vi } from "vitest";

import { usePostgresStorage } from "./test-storage.ts";
import { useTestDatabase } from "./testing.ts";

const getDb = useTestDatabase();
const storage = usePostgresStorage(getDb);

it("reads targets again once a lost listening connection is back", async ({ onTestFinished }) => {
  const { data: store, changes } = storage();
  const member = await signInTestMember(storage(), await createTestOrg(storage()), {
    subject: "watcher",
  });
  const diorama = await publishTestPage(storage(), member);
  const owner = accessTo(member, "read", { ...diorama, dataRules: [] });
  await store.write(owner, {
    writes: [{ op: "set", path: "tasks/a", data: { n: 1 }, ifVersion: null }],
  });
  const snapshots: DataSnapshot[] = [];
  const watching = watchData(
    { store, changes },
    owner,
    { path: "tasks/a" },
    {
      confirmAccess: async () => "current",
      onAccessChanged: () => undefined,
      onSnapshot: (snapshot) => snapshots.push(snapshot),
      onError: (error) => {
        throw error;
      },
    },
  );
  onTestFinished(async () => watching[Symbol.asyncDispose]());
  await vi.waitFor(async () => {
    const { rows } = await getDb().$client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
        WHERE datname = current_database() AND query = 'LISTEN diorama_changes'`,
    );
    expect(rows).toHaveLength(1);
  });
  // Changed without a notification, so only reading again on reconnecting can see it.
  await getDb().$client.query(
    `WITH bumped AS (UPDATE page_data SET seq = seq + 1 WHERE diorama_id = $1 RETURNING seq)
      UPDATE page_documents SET data = '{"n": 2}', version = (SELECT seq FROM bumped)
      WHERE diorama_id = $1 AND path = 'tasks/a'`,
    [diorama.id],
  );
  await vi.waitFor(
    () => {
      expect(snapshots.at(-1)).toMatchObject({ seq: 2, document: { data: { n: 2 } } });
    },
    { timeout: 5000 },
  );
});

it("leaves out the paths of a write that changed too many for a notification", async ({
  onTestFinished,
}) => {
  const { data: store, changes } = storage();
  const member = await signInTestMember(storage(), await createTestOrg(storage()), {
    subject: "importer",
  });
  const diorama = await publishTestPage(storage(), member);
  const heard: unknown[] = [];
  const opened = Promise.withResolvers<undefined>();
  const subscription = changes.subscribe(
    { subjectId: diorama.id, topic: "data" },
    {
      onChange: (change) => heard.push(change),
      onOpen: () => {
        opened.resolve(undefined);
      },
    },
  );
  onTestFinished(async () => subscription[Symbol.asyncDispose]());
  await opened.promise;
  await store.write(accessTo(member, "read", { ...diorama, dataRules: [] }), {
    writes: Array.from({ length: 200 }, (_, index) => ({
      op: "set" as const,
      path: `log/${String(index)}-${"x".repeat(40)}`,
      data: {},
      ifVersion: null,
    })),
  });
  await vi.waitFor(() => {
    expect(heard).toStrictEqual([{ seq: 1, paths: null }]);
  });
});
