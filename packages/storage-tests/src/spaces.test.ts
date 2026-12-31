import { deleteRequestedAccounts } from "@diorama-server/core/auth/delete-requested-accounts";
import { type OrgMember, orgUserOf, type Principal } from "@diorama-server/core/auth/principal";
import { createContentReader } from "@diorama-server/core/content/content-access";
import type { DataRules } from "@diorama-server/core/data/data-rules";
import {
  accessTo,
  createTestGrant,
  createTestOrg,
  createTestServices,
  discardFiles,
  endMembership,
  publishTestPage,
  sessionGrant,
  signInTestMember,
} from "@diorama-server/core/testing";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const notFound = { outcome: "not-found" };
const forbidden = { outcome: "forbidden" };
const files = [{ path: "index.html", content: new TextEncoder().encode("<title>New</title>") }];
const vote = { op: "set", path: "votes/a", data: { choice: 1 }, ifVersion: null } as const;
const dataRules: DataRules = [{ path: "votes", read: "editor", write: "editor" }];

type TestAudience = { group: string } | "everyone";

const signIn = async (orgId: string, subject: string, groups: string[] = []) =>
  signInTestMember(storage(), orgId, { subject: `${subject}-${orgId}`, groups });

const groupIdOf = async (orgId: string, name: string) => {
  const [group] = await storage().rows.find("groups", { orgId, name });
  return z.string().parse(group?.["id"]);
};

const addSpace = async (orgId: string, audience: TestAudience) => {
  const id = crypto.randomUUID();
  await storage().rows.insert("spaces", {
    id,
    orgId,
    name: "Handbook",
    audience: audience === "everyone" ? "everyone" : "group",
    groupId: audience === "everyone" ? null : await groupIdOf(orgId, audience.group),
  });
  return id;
};

const publishInSpace = async (author: OrgMember, spaceId: string) => {
  const { id, currentVersion } = await publishTestPage(storage(), author, dataRules);
  await storage().rows.update("dioramas", { id }, { ownerId: null, spaceId });
  return {
    id,
    orgId: author.orgId,
    owner: { type: "space", spaceId } as const,
    currentVersion,
  };
};

const setUp = async (audience: TestAudience = { group: "design" }) => {
  const orgId = await createTestOrg(storage());
  const [designer, engineer] = await Promise.all([
    signIn(orgId, "designer", ["design"]),
    signIn(orgId, "engineer", ["engineering"]),
  ]);
  const spaceId = await addSpace(orgId, audience);
  const diorama = await publishInSpace(designer, spaceId);
  return { orgId, designer, engineer, spaceId, diorama };
};

const actingAs = (principal: Principal) => {
  const services = createTestServices(storage());
  return {
    dioramas: services.dioramasFor(principal),
    comments: services.commentsFor({ principal }),
    data: services.dataFor(principal),
    sharing: services.sharingFor(principal),
    content: services.contentAccess,
  };
};

const expectNoAccess = async (principal: Principal, dioramaId: string) => {
  const { dioramas, comments, data } = actingAs(principal);
  await expect(dioramas.view(dioramaId)).resolves.toBeUndefined();
  await expect(data.write(dioramaId, { writes: [vote] })).resolves.toMatchObject(notFound);
  await expect(comments.create(dioramaId, { body: "Hi" })).resolves.toMatchObject(notFound);
  await expect(dioramas.delete(dioramaId)).resolves.toMatchObject(notFound);
};

describe("a space's diorama", () => {
  it("is open to its group as editors, and to nobody else", async () => {
    const { designer, engineer, diorama } = await setUp();
    const outsider = await signIn(await createTestOrg(storage()), "outsider", ["design"]);

    const { dioramas, comments, data } = actingAs(designer);
    await expect(dioramas.view(diorama.id)).resolves.toMatchObject({
      role: "editor",
      diorama: { ownerName: "Handbook", visibility: "people", hasOwnEntry: false },
    });
    await expect(data.write(diorama.id, { writes: [vote] })).resolves.toMatchObject({
      outcome: "written",
    });
    await expect(comments.create(diorama.id, { body: "Hi" })).resolves.toMatchObject({
      outcome: "created",
    });
    await expect(
      dioramas.publishChanges({
        dioramaId: diorama.id,
        baseVersionId: diorama.currentVersion.id,
        files,
      }),
    ).resolves.toMatchObject({ outcome: "published" });

    await expectNoAccess(engineer, diorama.id);
    await expectNoAccess(outsider, diorama.id);
  });

  it("can be open to everyone in its org", async () => {
    const { designer, engineer, diorama } = await setUp("everyone");
    const outsider = await signIn(await createTestOrg(storage()), "outsider");

    await expect(actingAs(engineer).dioramas.view(diorama.id)).resolves.toMatchObject({
      role: "editor",
      diorama: { visibility: "everyone" },
    });
    await expectNoAccess(outsider, diorama.id);

    await endMembership(storage(), orgUserOf(designer));
    await expectNoAccess(designer, diorama.id);
  });

  it("can't be shared, archived or deleted by its editors, not even by who made it", async () => {
    const { designer, diorama } = await setUp();
    const { dioramas, sharing } = actingAs(designer);

    await expect(sharing.get(diorama.id)).resolves.toMatchObject(forbidden);
    await expect(sharing.save(diorama.id, { baseVersion: 0, entries: [] })).resolves.toMatchObject(
      forbidden,
    );
    await expect(dioramas.setArchived(diorama.id, true)).resolves.toMatchObject(forbidden);
    await expect(dioramas.delete(diorama.id)).resolves.toMatchObject(forbidden);

    await storage().rows.update(
      "dioramas",
      { id: diorama.id },
      { deletedAt: Temporal.Now.instant() },
    );
    await expect(dioramas.restore(diorama.id)).resolves.not.toMatchObject({ outcome: "restored" });
    await expect(dioramas.listDeleted({ limit: 10 })).resolves.toMatchObject({ dioramas: [] });
  });

  it("can also be shared with other people, who keep the highest of their roles", async () => {
    const { orgId, designer, engineer, diorama } = await setUp();
    const guest = await signIn(await createTestOrg(storage(), "personal"), "guest");
    const entry = { dioramaId: diorama.id, orgId, subject: "person", role: "viewer" };
    await storage().rows.insert(
      "dioramaAccess",
      { ...entry, userId: designer.id },
      { ...entry, userId: engineer.id },
    );
    await storage().rows.insert("guestAccess", {
      dioramaId: diorama.id,
      userId: guest.id,
      role: "commenter",
    });

    const roles = [
      [designer, "editor"],
      [engineer, "viewer"],
      [guest, "commenter"],
    ] as const;
    for (const [person, role] of roles) {
      const { dioramas } = actingAs(person);
      await expect(dioramas.view(diorama.id)).resolves.toMatchObject({
        role,
        diorama: { visibility: "people", hasOwnEntry: true },
      });
      await expect(dioramas.list({ limit: 10 })).resolves.toMatchObject({
        dioramas: [{ id: diorama.id }],
      });
    }
  });

  it("can also be shared with everyone in its org", async () => {
    const { orgId, designer, engineer, diorama } = await setUp();
    await storage().rows.insert("dioramaAccess", {
      dioramaId: diorama.id,
      orgId,
      subject: "everyone",
      userId: null,
      role: "viewer",
    });

    await expect(actingAs(designer).dioramas.view(diorama.id)).resolves.toMatchObject({
      role: "editor",
    });
    const { dioramas } = actingAs(engineer);
    await expect(dioramas.view(diorama.id)).resolves.toMatchObject({
      role: "viewer",
      diorama: { visibility: "everyone", hasOwnEntry: false },
    });
    await expect(dioramas.list({ limit: 10, scope: "everyone" })).resolves.toMatchObject({
      dioramas: [{ id: diorama.id }],
    });
  });

  it("isn't listed for its group, except where someone pinned it", async () => {
    const { orgId, designer, diorama } = await setUp();
    const own = await publishTestPage(storage(), designer);
    const { dioramas } = actingAs(designer);
    await dioramas.setPinned(diorama.id, true);

    await expect(dioramas.list({ limit: 10, scope: "owned" })).resolves.toMatchObject({
      dioramas: [{ id: own.id }],
    });
    await expect(dioramas.list({ limit: 10 })).resolves.toMatchObject({
      dioramas: [{ id: own.id }],
      pinnedDioramas: [{ id: diorama.id }],
    });

    await signIn(orgId, "designer", ["engineering"]);
    await expect(dioramas.list({ limit: 10 })).resolves.toMatchObject({
      dioramas: [{ id: own.id }],
      pinnedDioramas: [],
    });
  });

  it("closes everywhere once its reader leaves the group", async () => {
    const { orgId, designer, spaceId, diorama } = await setUp();
    const as = actingAs(designer);
    const oauthGrantId = await createTestGrant(storage(), designer);
    const host = {
      kind: "version",
      dioramaId: diorama.id,
      versionId: diorama.currentVersion.id,
    } as const;
    const grant = await sessionGrant(storage(), designer, diorama);
    const download = await as.content.createDownloadToken(designer, { ...host, oauthGrantId });
    if (!download) throw new Error("There is no download token");
    const reader = createContentReader({
      content: storage().contentServer.content,
      files: discardFiles,
    });
    const publish = accessTo(designer, "publish", diorama, ["editor"]);
    const read = accessTo(designer, "read", { ...diorama, dataRules }, ["editor"]);

    await expect(reader.resolve(grant, host, "index.html")).resolves.toBeDefined();
    await expect(reader.dataAccess(grant, host)).resolves.toMatchObject({
      role: "editor",
      diorama: { owner: { type: "space", spaceId } },
    });
    await expect(
      reader.resolveDownloadToken(download.token, host, "index.html"),
    ).resolves.toBeDefined();

    await signIn(orgId, "designer", ["engineering"]);

    await expectNoAccess(designer, diorama.id);
    await expect(reader.resolve(grant, host, "index.html")).resolves.toBeUndefined();
    await expect(reader.dataAccess(grant, host)).resolves.toBeUndefined();
    await expect(
      reader.resolveDownloadToken(download.token, host, "index.html"),
    ).resolves.toBeUndefined();
    await expect(
      storage().dioramas.publishVersion(publish, {
        baseVersionId: diorama.currentVersion.id,
        page: {},
        dataRules: [],
        files: [],
        resolves: undefined,
      }),
    ).resolves.toStrictEqual(notFound);
    await expect(
      storage().contentServer.data.write(read, { writes: [vote] }),
    ).resolves.toStrictEqual(notFound);
  });

  it("doesn't end with the account of who published it", async () => {
    const { orgId, designer, diorama } = await setUp();
    const colleague = await signIn(orgId, "colleague", ["design"]);
    const own = await publishTestPage(storage(), designer);
    const as = actingAs(designer);
    await as.data.write(diorama.id, { writes: [vote] });
    await as.comments.create(diorama.id, { body: "Mine" });

    const { accountDeletions, rows } = storage();
    await accountDeletions.request(designer.id);
    await expect(actingAs(colleague).dioramas.view(diorama.id)).resolves.toBeDefined();
    await expect(accountDeletions.listOwnDioramas(designer.id, 10)).resolves.toStrictEqual([
      { orgId, dioramaId: own.id },
    ]);
    await accountDeletions.purgeOwnDiorama(designer.id, { orgId, dioramaId: diorama.id });
    await rows.update(
      "accountDeletions",
      { userId: designer.id },
      { requestedAt: Temporal.Now.instant().subtract({ hours: 1 }) },
    );
    await expect(deleteRequestedAccounts(storage())).resolves.toStrictEqual([]);

    await expect(rows.find("users", { id: designer.id })).resolves.toStrictEqual([]);
    await expect(rows.find("dioramas", { id: own.id })).resolves.toStrictEqual([]);
    await expect(actingAs(colleague).dioramas.view(diorama.id)).resolves.toMatchObject({
      role: "editor",
    });
    await expect(
      actingAs(colleague).dioramas.versionHistory(diorama.id, { limit: 10 }),
    ).resolves.toMatchObject({ versions: [{ publisher: { id: undefined, name: undefined } }] });
  });
});

const refusalOf = async (write: Promise<void>) => write.then(() => "accepted", storage().refusalIn);

describe("the database refuses", () => {
  it("a diorama with two owners, with none, or in another org's space", async () => {
    const { designer, spaceId, diorama } = await setUp();
    const { rows } = storage();
    const elsewhere = await addSpace(await createTestOrg(storage()), "everyone");
    const refusalOfOwner = async (set: Record<string, unknown>) =>
      refusalOf(rows.update("dioramas", { id: diorama.id }, set));

    await expect(refusalOfOwner({ ownerId: designer.id, spaceId })).resolves.toBe("check");
    await expect(refusalOfOwner({ ownerId: null, spaceId: null })).resolves.toBe("check");
    await expect(refusalOfOwner({ spaceId: elsewhere })).resolves.toBe("foreign-key");
  });

  it("another org's group, and deleting a group that a space uses", async () => {
    const { orgId, designer, spaceId } = await setUp();
    const { rows } = storage();
    const otherOrgId = await createTestOrg(storage());
    await signIn(otherOrgId, "stranger", ["design"]);
    const theirGroupId = await groupIdOf(otherOrgId, "design");

    await expect(
      refusalOf(rows.insert("membershipGroups", { ...orgUserOf(designer), groupId: theirGroupId })),
    ).resolves.toBe("foreign-key");
    await expect(
      refusalOf(rows.update("spaces", { id: spaceId }, { groupId: theirGroupId })),
    ).resolves.toBe("foreign-key");
    await expect(
      refusalOf(rows.update("spaces", { id: spaceId }, { groupId: null })),
    ).resolves.toBe("check");
    await expect(
      refusalOf(rows.delete("groups", { id: await groupIdOf(orgId, "design") })),
    ).resolves.toBe("foreign-key");
  });
});

it("a group outlives its last member, and opens its spaces to whoever joins it next", async () => {
  const { orgId, designer, diorama } = await setUp();
  const groupId = await groupIdOf(orgId, "design");
  await signIn(orgId, "designer");
  await expectNoAccess(designer, diorama.id);

  const joiner = await signIn(orgId, "joiner", ["design"]);
  await expect(groupIdOf(orgId, "design")).resolves.toBe(groupId);
  await expect(actingAs(joiner).dioramas.view(diorama.id)).resolves.toMatchObject({
    role: "editor",
  });
});

it("people who sign in at the same time with the same new groups all get them", async () => {
  const orgId = await createTestOrg(storage());
  const names = Array.from({ length: 8 }, (_, index) => `group-${index}`);
  const signedIn = await Promise.all(
    Array.from({ length: 12 }, async (_, index) =>
      signIn(orgId, `person-${index}`, [...names.slice(index % 8), ...names.slice(0, index % 8)]),
    ),
  );
  for (const { groups } of signedIn) expect(groups).toStrictEqual(names);
  await expect(storage().rows.find("groups", { orgId })).resolves.toHaveLength(names.length);
});
