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
  nextMillisecond,
  personWith,
  publishTestPage,
  sessionGrant,
  shareDiorama,
  signInTestMember,
} from "@diorama-server/core/testing";
import { typeId } from "@diorama-server/core/type-ids";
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
  it("is open to its group as managers, and to nobody else", async () => {
    const { designer, engineer, diorama } = await setUp();
    const outsider = await signIn(await createTestOrg(storage()), "outsider", ["design"]);

    const { dioramas, comments, data } = actingAs(designer);
    await expect(dioramas.view(diorama.id)).resolves.toMatchObject({
      role: "manager",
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
      role: "manager",
      diorama: { visibility: "everyone" },
    });
    await expectNoAccess(outsider, diorama.id);

    await endMembership(storage(), orgUserOf(designer));
    await expectNoAccess(designer, diorama.id);
  });

  it("can't be shared or deleted permanently, not even by who made it", async () => {
    const { designer, diorama } = await setUp();
    const { dioramas, sharing } = actingAs(designer);
    const refused = { ...forbidden, role: "manager" };

    await expect(sharing.get(diorama.id)).resolves.toMatchObject(refused);
    await expect(sharing.save(diorama.id, { baseVersion: 0, entries: [] })).resolves.toMatchObject(
      refused,
    );
    await dioramas.delete(diorama.id);
    await expect(dioramas.purge(diorama.id)).resolves.toStrictEqual(notFound);
    await expect(storage().rows.find("dioramas", { id: diorama.id })).resolves.toHaveLength(1);
  });

  it("can be archived, deleted and restored by everyone in the space, but not by others it's shared with", async () => {
    const { orgId, designer, engineer, diorama } = await setUp();
    const colleague = await signIn(orgId, "colleague", ["design"]);
    await storage().rows.insert("dioramaAccess", {
      dioramaId: diorama.id,
      orgId,
      subject: "person",
      userId: engineer.id,
      role: "editor",
    });
    const theirs = actingAs(engineer).dioramas;
    await expect(theirs.setArchived(diorama.id, true)).resolves.toMatchObject(forbidden);
    await expect(theirs.delete(diorama.id)).resolves.toMatchObject(forbidden);

    const { dioramas } = actingAs(colleague);
    await expect(dioramas.setArchived(diorama.id, true)).resolves.toStrictEqual({
      outcome: "changed",
    });
    await expect(dioramas.delete(diorama.id)).resolves.toStrictEqual({ outcome: "deleted" });
    await expect(theirs.restore(diorama.id)).resolves.toStrictEqual(notFound);
    await expect(actingAs(designer).dioramas.restore(diorama.id)).resolves.toStrictEqual({
      outcome: "restored",
    });
    await expect(dioramas.view(diorama.id)).resolves.toMatchObject({ diorama: { archived: true } });
  });

  it("shows everyone in the space the page data that only owners see, but nobody's private area", async () => {
    const { orgId, designer, diorama } = await setUp();
    const colleague = await signIn(orgId, "colleague", ["design"]);
    const answer = { ...vote, path: "answers/a" };
    const secret = { ...vote, path: `data/users/${typeId("usr", designer.id)}/a` };
    await expect(
      actingAs(designer).data.write(diorama.id, { writes: [answer, secret] }),
    ).resolves.toMatchObject({ outcome: "written" });

    const { data } = actingAs(colleague);
    await expect(data.get(diorama.id, answer.path)).resolves.toMatchObject({ outcome: "read" });
    await expect(data.get(diorama.id, secret.path)).resolves.toMatchObject(forbidden);
  });

  it("is listed in its space, also when archived, and only for people who can use the space", async () => {
    const { orgId, designer, engineer, spaceId, diorama } = await setUp();
    const colleague = await signIn(orgId, "colleague", ["design"]);
    const archived = await publishInSpace(designer, spaceId);
    await actingAs(colleague).dioramas.setArchived(archived.id, true);
    await publishInSpace(engineer, await addSpace(orgId, { group: "engineering" }));
    await publishTestPage(storage(), colleague);
    const page = { limit: 1, offset: 0, query: undefined };

    const { dioramas } = actingAs(colleague);
    await expect(dioramas.list({ ...page, spaceId, archived: false })).resolves.toMatchObject({
      dioramas: [{ id: diorama.id }],
    });
    await expect(dioramas.list({ ...page, spaceId, archived: true })).resolves.toMatchObject({
      dioramas: [{ id: archived.id }],
    });
    await expect(
      dioramas.list({ ...page, spaceId, archived: false, query: "missing" }),
    ).resolves.toMatchObject({ dioramas: [] });
    await expect(
      actingAs(engineer).dioramas.list({ ...page, spaceId, archived: false }),
    ).resolves.toStrictEqual(notFound);
  });

  it("is found once among everything, and page by page in its space", async () => {
    const { designer, engineer, spaceId, diorama } = await setUp();
    const second = await publishInSpace(designer, spaceId);
    const own = await publishTestPage(storage(), designer);
    const { dioramas } = actingAs(designer);
    const list = async (
      args: Omit<Parameters<typeof dioramas.list>[0], "limit">,
      person = designer,
    ) => {
      const listed = await actingAs(person).dioramas.list({ limit: 1, ...args });
      if (listed.outcome !== "listed") return listed;
      return { ids: listed.dioramas.map(({ id }) => id), cursor: listed.nextCursor };
    };
    const pagesOf = async (args: Parameters<typeof list>[0]) => {
      const ids: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list(cursor === undefined ? args : { cursor });
        if (!("ids" in page)) throw new Error(page.outcome);
        ids.push(...page.ids);
        ({ cursor } = page);
      } while (cursor !== undefined);
      return ids.toSorted();
    };

    await expect(pagesOf({ scope: "all" })).resolves.toStrictEqual(
      [diorama.id, second.id, own.id].toSorted(),
    );
    await expect(pagesOf({ spaceId })).resolves.toStrictEqual([diorama.id, second.id].toSorted());
    await expect(list({ scope: "all" }, engineer)).resolves.toMatchObject({ ids: [] });
    await expect(list({ scope: "owned", spaceId })).resolves.toMatchObject({ outcome: "invalid" });
    const first = await list({ spaceId });
    const cursor = "cursor" in first ? first.cursor : undefined;
    await expect(list({ cursor, scope: "all" })).resolves.toMatchObject({ outcome: "invalid" });
    await expect(list({ cursor }, engineer)).resolves.toStrictEqual(notFound);
  });

  it("is listed once deleted for everyone in the space, beside what they own", async () => {
    const { orgId, designer, engineer, diorama } = await setUp();
    const colleague = await signIn(orgId, "colleague", ["design"]);
    const own = await publishTestPage(storage(), colleague);
    await actingAs(designer).dioramas.delete(diorama.id);
    await nextMillisecond();
    await actingAs(colleague).dioramas.delete(own.id);

    const deletedFor = async (person: OrgMember) => {
      const listed = await actingAs(person).dioramas.listDeleted({ limit: 10 });
      if (listed.outcome !== "listed") throw new Error("Listing failed");
      return listed.dioramas.map(({ id }) => id);
    };
    await expect(deletedFor(colleague)).resolves.toStrictEqual([own.id, diorama.id]);
    await expect(deletedFor(designer)).resolves.toStrictEqual([diorama.id]);
    await expect(deletedFor(engineer)).resolves.toStrictEqual([]);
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
      [designer, "manager"],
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
      role: "manager",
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
    const publish = accessTo(designer, "publish", diorama, ["manager"]);
    const read = accessTo(designer, "read", { ...diorama, dataRules }, ["manager"]);

    await expect(reader.resolve(grant, host, "index.html")).resolves.toBeDefined();
    await expect(reader.dataAccess(grant, host)).resolves.toMatchObject({
      role: "manager",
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

    const { dioramas, rows } = storage();
    await expect(
      dioramas.setArchived(accessTo(designer, "archive", diorama, ["manager"]), true),
    ).resolves.toStrictEqual(notFound);
    await expect(
      dioramas.deleteDiorama(accessTo(designer, "delete", diorama, ["manager"])),
    ).resolves.toStrictEqual(notFound);
    const deletedAt = Temporal.Now.instant();
    await rows.update("dioramas", { id: diorama.id }, { deletedAt });
    await expect(
      dioramas.restoreDiorama(
        accessTo(designer, "restore", { ...diorama, deletedAt }, ["manager"]),
      ),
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
      role: "manager",
    });
    await expect(
      actingAs(colleague).dioramas.versionHistory(diorama.id, { limit: 10 }),
    ).resolves.toMatchObject({ versions: [{ publisher: { id: undefined, name: undefined } }] });
  });
});

const ownLibrary = { type: "own-library" } as const;
const moved = { outcome: "moved" };

describe("moving a diorama", () => {
  it("into a space ends its sharing, and gives it to everyone there", async () => {
    const { orgId, designer, engineer, spaceId } = await setUp();
    const colleague = await signIn(orgId, "colleague", ["design"]);
    const guest = await signIn(await createTestOrg(storage(), "personal"), "guest");
    const { id } = await publishTestPage(storage(), designer);
    await shareDiorama(storage(), designer, id, [personWith("editor", engineer)]);
    await storage().rows.insert("guestAccess", {
      dioramaId: id,
      userId: guest.id,
      role: "viewer",
    });
    const tokens: string[] = [];
    const { invitationsFor, proposalsFor } = createTestServices(
      storage(),
      discardFiles,
      async ({ token }) => {
        tokens.push(token);
        return "accepted";
      },
    );
    if (!invitationsFor) throw new Error("There are no invitations without an email sender");
    const to = "invited@example.com";
    await invitationsFor(designer).invite(id, { emails: [to], role: "viewer" });
    const proposals = proposalsFor(designer, {
      id: await createTestGrant(storage(), designer),
      sharesFromChat: false,
    });
    const proposed = await proposals.propose(id, [
      { to: { kind: "email", email: to }, role: "viewer" },
    ]);
    if (proposed.outcome !== "proposed") throw new Error(proposed.outcome);

    const { sharing } = actingAs(designer);
    await expect(sharing.move(id, { type: "space", spaceId })).resolves.toStrictEqual(moved);

    for (const member of [designer, colleague]) {
      await expect(actingAs(member).dioramas.view(id)).resolves.toMatchObject({
        role: "manager",
        diorama: { ownerName: "Handbook", hasOwnEntry: false },
      });
    }
    await expectNoAccess(engineer, id);
    await expectNoAccess(guest, id);
    await expect(invitationsFor(engineer).accept(tokens.at(-1) ?? "")).resolves.toMatchObject({
      outcome: "not-usable",
    });
    const cleared = ["dioramaAccess", "guestAccess", "invitations", "sharingProposals"] as const;
    for (const table of cleared) {
      await expect(storage().rows.find(table, { dioramaId: id })).resolves.toStrictEqual([]);
    }
  });

  it("out of a space gives it to whoever moves it, privately", async () => {
    const { orgId, designer, engineer, diorama } = await setUp();
    const colleague = await signIn(orgId, "colleague", ["design"]);
    await storage().rows.insert("dioramaAccess", {
      dioramaId: diorama.id,
      orgId,
      subject: "person",
      userId: engineer.id,
      role: "viewer",
    });

    await expect(actingAs(colleague).sharing.move(diorama.id, ownLibrary)).resolves.toStrictEqual(
      moved,
    );
    await expect(actingAs(colleague).dioramas.view(diorama.id)).resolves.toMatchObject({
      role: "owner",
    });
    await expectNoAccess(designer, diorama.id);
    await expectNoAccess(engineer, diorama.id);
  });

  it("works between spaces, but not into one the person can't use", async () => {
    const { orgId, designer, engineer, diorama } = await setUp();
    const [open, engineering, elsewhere] = await Promise.all([
      addSpace(orgId, "everyone"),
      addSpace(orgId, { group: "engineering" }),
      createTestOrg(storage()).then(async (otherOrgId) => addSpace(otherOrgId, "everyone")),
    ]);
    const { sharing } = actingAs(designer);

    for (const spaceId of [engineering, elsewhere, crypto.randomUUID()]) {
      await expect(sharing.move(diorama.id, { type: "space", spaceId })).resolves.toStrictEqual({
        outcome: "space-not-usable",
      });
    }
    await expectNoAccess(engineer, diorama.id);

    await expect(sharing.move(diorama.id, { type: "space", spaceId: open })).resolves.toStrictEqual(
      moved,
    );
    await expect(actingAs(engineer).dioramas.view(diorama.id)).resolves.toMatchObject({
      role: "manager",
    });
  });

  it("to where it already is keeps its sharing", async () => {
    const { designer, engineer } = await setUp();
    const { id } = await publishTestPage(storage(), designer);
    await shareDiorama(storage(), designer, id, [personWith("viewer", engineer)]);

    await expect(actingAs(designer).sharing.move(id, ownLibrary)).resolves.toStrictEqual(moved);
    await expect(actingAs(engineer).dioramas.view(id)).resolves.toMatchObject({ role: "viewer" });
  });

  it("is refused for others' dioramas and deleted ones", async () => {
    const { designer, engineer, spaceId, diorama } = await setUp();
    const { id } = await publishTestPage(storage(), engineer);
    const { sharing, dioramas } = actingAs(designer);
    const into = { type: "space", spaceId } as const;

    await expect(sharing.move(id, into)).resolves.toStrictEqual(notFound);
    await shareDiorama(storage(), engineer, id, [personWith("editor", designer)]);
    await expect(sharing.move(id, into)).resolves.toMatchObject(forbidden);
    await dioramas.delete(diorama.id);
    await expect(sharing.move(diorama.id, ownLibrary)).resolves.toMatchObject(notFound);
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
    role: "manager",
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
