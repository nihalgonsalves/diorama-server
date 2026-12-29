import {
  accessTo,
  createTestOrg,
  publishTestPage,
  signInTestMember,
} from "@diorama-server/core/testing";
import { expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

it("a copy isn't made once its source is purged, as the source's contributors are gone", async () => {
  const store = storage().dioramas;
  const owner = await signInTestMember(storage(), await createTestOrg(storage()), {
    subject: "owner",
  });
  const source = await publishTestPage(storage(), owner);
  const copiedFrom = accessTo(owner, "read", source);
  await storage().rows.delete("dioramas", { id: source.id });

  const copyId = crypto.randomUUID();
  await expect(
    store.createDiorama({
      id: copyId,
      orgId: owner.orgId,
      ownerId: owner.id,
      page: source.currentVersion,
      dataRules: [],
      files: [{ path: "index.html", sha256: "0", size: 0, contentType: "text/html" }],
      copiedFrom,
    }),
  ).resolves.toStrictEqual({ outcome: "not-found" });
  await expect(store.getDiorama(copyId, owner)).resolves.toBeUndefined();
});

it("a copy keeps its source's contributors, also when one of them makes it", async () => {
  const orgId = await createTestOrg(storage());
  const owner = await signInTestMember(storage(), orgId, { subject: "copier" });
  const source = await publishTestPage(storage(), owner);
  const copied = await storage().dioramas.createDiorama({
    id: crypto.randomUUID(),
    orgId,
    ownerId: owner.id,
    page: {},
    dataRules: [],
    files: [{ path: "index.html", sha256: "0", size: 0, contentType: "text/html" }],
    copiedFrom: accessTo(owner, "read", source),
  });
  expect(copied).toMatchObject({
    outcome: "created",
    diorama: { currentVersion: { contentContributors: [{ id: owner.id }] } },
  });
});
