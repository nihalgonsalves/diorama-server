import type { AuthorizedDiorama } from "@diorama-server/core/auth/authorization";
import type { DioramaAction } from "@diorama-server/core/auth/diorama-actions";
import type { OrgMember, Principal } from "@diorama-server/core/auth/principal";
import type { GuestRole } from "@diorama-server/core/auth/roles";
import { createContentReader } from "@diorama-server/core/content/content-access";
import type { DataRules } from "@diorama-server/core/data/data-rules";
import {
  accessWith,
  createTestGrant,
  createTestOrg,
  createTestServices,
  discardFiles,
  everyoneWith,
  personOwner,
  personWith,
  publishTestPage,
  sessionGrant,
  shareDiorama,
  signInTestMember,
} from "@diorama-server/core/testing";
import { typeId } from "@diorama-server/core/type-ids";
import { describe, expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const notFound = { outcome: "not-found" };
const forbidden = { outcome: "forbidden" };
const files = [{ path: "index.html", content: new TextEncoder().encode("<title>New</title>") }];
const vote = { op: "set", path: "votes/a", data: { choice: 1 }, ifVersion: null } as const;
const dataRules: DataRules = [{ path: "votes", read: "viewer", write: "viewer" }];

const fromStart = { cursor: 0, maxAge: undefined, limit: 10 };

const signInAlone = async (identity: { name?: string; email?: string } = {}) =>
  signInTestMember(storage(), await createTestOrg(storage(), "personal"), {
    subject: crypto.randomUUID(),
    ...identity,
  });

const addGuest = async (dioramaId: string, { id: userId }: Principal, role: GuestRole) =>
  storage().rows.insert("guestAccess", { dioramaId, userId, role });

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

const setUp = async (role: GuestRole) => {
  const [owner, guest] = await Promise.all([signInAlone(), signInAlone()]);
  const diorama = await publishTestPage(storage(), owner, dataRules);
  await addGuest(diorama.id, guest, role);
  return { owner, guest, diorama };
};

const guestAccessTo = <Action extends DioramaAction>(
  guest: Principal,
  action: Action,
  diorama: Omit<AuthorizedDiorama, "standing">,
) =>
  accessWith(
    guest,
    action,
    { ...diorama, dataRules },
    { kind: "guest", userId: guest.id, role: "commenter" },
  );

const copyAs = async (
  { id: ownerId, orgId }: OrgMember,
  copiedFrom: ReturnType<typeof guestAccessTo<"read">>,
) =>
  storage().dioramas.createDiorama({
    id: crypto.randomUUID(),
    orgId,
    ownerId,
    page: {},
    dataRules: [],
    files: [{ path: "index.html", sha256: "0", size: 0, contentType: "text/html" }],
    copiedFrom,
  });

const readerFor = () =>
  createContentReader({ content: storage().contentServer.content, files: discardFiles });

it.each([
  ["editor", "check"],
  ["owner", "check"],
] as const)("the database refuses a guest with the role %s", async (role, refusal) => {
  const { diorama } = await setUp("viewer");
  const { id: userId } = await signInAlone();
  await expect(
    storage().rows.insert("guestAccess", { dioramaId: diorama.id, userId, role }),
  ).rejects.toSatisfy((error) => storage().refusalIn(error) === refusal);
});

it.each(["viewer", "commenter"] as const)("a %s can use one diorama only", async (role) => {
  const { owner, guest, diorama } = await setUp(role);
  const other = await publishTestPage(storage(), owner, dataRules);
  await storage().rows.insert("dioramaAccess", {
    dioramaId: other.id,
    orgId: owner.orgId,
    subject: "everyone",
    userId: null,
    role: "editor",
  });
  const { dioramas, comments, data, sharing } = actingAs(guest);

  await expect(dioramas.view(diorama.id)).resolves.toMatchObject({ role });
  await expect(dioramas.list({ limit: 10, scope: "shared" })).resolves.toMatchObject({
    dioramas: [{ id: diorama.id, hasOwnEntry: true, visibility: "people" }],
  });
  await expect(data.write(diorama.id, { writes: [vote] })).resolves.toMatchObject({
    outcome: "written",
  });
  await expect(data.get(diorama.id, vote.path)).resolves.toMatchObject({ outcome: "read" });
  await expect(comments.list(diorama.id, { unresolvedOnly: false })).resolves.toBeDefined();
  await expect(comments.create(diorama.id, { body: "Hi" })).resolves.toMatchObject(
    role === "commenter" ? { outcome: "created" } : forbidden,
  );

  const baseVersionId = diorama.currentVersion.id;
  await expect(
    dioramas.publishChanges({ dioramaId: diorama.id, baseVersionId, files }),
  ).resolves.toMatchObject(forbidden);
  await expect(dioramas.delete(diorama.id)).resolves.toMatchObject(forbidden);
  await expect(sharing.get(diorama.id)).resolves.toMatchObject(forbidden);
  await expect(sharing.setGuestRole(diorama.id, guest.id, "commenter")).resolves.toMatchObject(
    forbidden,
  );

  await expect(dioramas.view(other.id)).resolves.toBeUndefined();
  await expect(data.get(other.id, vote.path)).resolves.toMatchObject(notFound);
  await expect(comments.create(other.id, { body: "Hi" })).resolves.toMatchObject(notFound);
});

it("access as a guest gives a member of the diorama's org nothing", async () => {
  const orgId = await createTestOrg(storage());
  const owner = await signInTestMember(storage(), orgId, { subject: "org-owner" });
  const member = await signInTestMember(storage(), orgId, { subject: "org-member" });
  const diorama = await publishTestPage(storage(), owner);
  await addGuest(diorama.id, member, "commenter");
  await expect(actingAs(member).dioramas.view(diorama.id)).resolves.toBeUndefined();

  await shareDiorama(storage(), owner, diorama.id, [personWith("viewer", member)]);
  await expect(actingAs(member).dioramas.view(diorama.id)).resolves.toMatchObject({
    role: "viewer",
  });
});

describe("ending a guest's access", () => {
  const removals = {
    "the owner removes them": async (
      owner: OrgMember,
      guest: OrgMember,
      dioramaId: string,
    ): Promise<unknown> => actingAs(owner).sharing.removeGuest(dioramaId, guest.id),
    "they leave": async (
      _owner: OrgMember,
      guest: OrgMember,
      dioramaId: string,
    ): Promise<unknown> => actingAs(guest).sharing.leave(dioramaId),
  };

  it.each(["the owner removes them", "they leave"] as const)(
    "takes effect everywhere when %s",
    async (removal) => {
      const { owner, guest, diorama } = await setUp("commenter");
      const as = actingAs(guest);
      await as.dioramas.setPinned(diorama.id, true);
      await as.data.write(diorama.id, { writes: [vote] });
      const started = await as.comments.create(diorama.id, { body: "Mine" });
      if (started.outcome !== "created") throw new Error(started.outcome);

      const oauthGrantId = await createTestGrant(storage(), guest);
      const host = {
        kind: "version",
        dioramaId: diorama.id,
        versionId: diorama.currentVersion.id,
      } as const;
      const grant = await sessionGrant(storage(), guest, diorama);
      const download = await as.content.createDownloadToken(guest, { ...host, oauthGrantId });
      if (!download) throw new Error("There is no download token");
      const events = createTestServices(storage()).commentEventsFor({
        principal: guest,
        grantId: oauthGrantId,
      });
      const reader = readerFor();
      await expect(reader.resolve(grant, host, "index.html")).resolves.toBeDefined();
      await expect(reader.dataAccess(grant, host)).resolves.toMatchObject({ role: "commenter" });
      await expect(
        reader.resolveDownloadToken(download.token, host, "index.html"),
      ).resolves.toBeDefined();
      await expect(events.poll(diorama.id, fromStart)).resolves.not.toMatchObject(notFound);

      await removals[removal](owner, guest, diorama.id);

      await expect(as.dioramas.view(diorama.id)).resolves.toBeUndefined();
      await expect(as.dioramas.list({ limit: 10 })).resolves.toMatchObject({
        dioramas: [],
        pinnedDioramas: [],
      });
      await expect(as.data.get(diorama.id, vote.path)).resolves.toMatchObject(notFound);
      await expect(
        as.comments.list(diorama.id, { unresolvedOnly: false }),
      ).resolves.toBeUndefined();
      await expect(as.comments.delete(started.id)).resolves.toMatchObject(notFound);
      await expect(reader.resolve(grant, host, "index.html")).resolves.toBeUndefined();
      await expect(reader.currentVersionId(grant, host)).resolves.toBeUndefined();
      await expect(reader.dataAccess(grant, host)).resolves.toBeUndefined();
      await expect(
        reader.resolveDownloadToken(download.token, host, "index.html"),
      ).resolves.toBeUndefined();
      await expect(events.poll(diorama.id, fromStart)).resolves.toMatchObject(notFound);
    },
  );

  it("refuses writes whose access was checked before", async () => {
    const { owner, guest, diorama } = await setUp("commenter");
    const comment = guestAccessTo(guest, "comment", diorama);
    const read = guestAccessTo(guest, "read", diorama);
    await expect(copyAs(guest, read)).resolves.toMatchObject({
      outcome: "created",
      diorama: { orgId: guest.orgId, owner: personOwner(guest) },
    });

    await actingAs(owner).sharing.removeGuest(diorama.id, guest.id);

    await expect(copyAs(guest, read)).resolves.toStrictEqual(notFound);
    await expect(
      storage().comments.create(
        comment,
        {
          versionId: diorama.currentVersion.id,
          threadId: undefined,
          agent: undefined,
          viaApp: undefined,
          body: "Late",
          anchor: undefined,
        },
        { count: 10, since: Temporal.Now.instant().subtract({ minutes: 1 }) },
      ),
    ).resolves.toStrictEqual(notFound);
    await expect(
      storage().contentServer.data.write(read, { writes: [vote] }),
    ).resolves.toStrictEqual(notFound);
  });
});

it("the owner changes a guest's role, but can't add a guest or choose another role", async () => {
  const { owner, guest, diorama } = await setUp("viewer");
  const stranger = await signInAlone();
  const { sharing } = actingAs(owner);

  await expect(sharing.get(diorama.id)).resolves.toMatchObject({
    version: 0,
    entries: [],
    guests: [{ userId: guest.id, role: "viewer" }],
  });
  await expect(sharing.setGuestRole(diorama.id, guest.id, "commenter")).resolves.toMatchObject({
    outcome: "saved",
    version: 1,
    guests: [{ userId: guest.id, role: "commenter" }],
  });
  await expect(actingAs(guest).dioramas.view(diorama.id)).resolves.toMatchObject({
    role: "commenter",
  });

  for (const change of [
    sharing.setGuestRole(diorama.id, stranger.id, "viewer"),
    sharing.removeGuest(diorama.id, stranger.id),
  ]) {
    await expect(change).resolves.toMatchObject({
      outcome: "not-a-guest",
      current: { version: 1, guests: [{ userId: guest.id }] },
    });
  }
  for (const outsider of [guest, stranger]) {
    await expect(
      sharing.save(diorama.id, { baseVersion: 1, entries: [personWith("viewer", outsider)] }),
    ).resolves.toStrictEqual({ outcome: "not-members", userIds: [outsider.id] });
  }
});

it("saving the entries for members keeps the guests", async () => {
  const orgId = await createTestOrg(storage());
  const owner = await signInTestMember(storage(), orgId, { subject: "team-owner" });
  const guest = await signInAlone();
  const diorama = await publishTestPage(storage(), owner);
  await addGuest(diorama.id, guest, "viewer");
  await shareDiorama(storage(), owner, diorama.id, [everyoneWith("editor")]);
  await shareDiorama(storage(), owner, diorama.id, []);
  await expect(actingAs(guest).dioramas.view(diorama.id)).resolves.toMatchObject({
    role: "viewer",
  });
});

it("people without a name stay nameless to people in other orgs", async () => {
  const [owner, guest] = await Promise.all([
    signInAlone({ email: "owner@example.com" }),
    signInAlone({ email: "guest@example.com" }),
  ]);
  const diorama = await publishTestPage(storage(), owner);
  await addGuest(diorama.id, guest, "commenter");
  await actingAs(owner).comments.create(diorama.id, { body: "From the owner" });
  await actingAs(guest).comments.create(diorama.id, { body: "From the guest" });

  const shownTo = async (viewer: OrgMember) => {
    const { dioramas, comments } = actingAs(viewer);
    const [viewed, listed] = await Promise.all([
      dioramas.view(diorama.id),
      comments.list(diorama.id, { unresolvedOnly: false }),
    ]);
    return JSON.stringify([viewed, listed]);
  };
  const [toOwner, toGuest] = await Promise.all([shownTo(owner), shownTo(guest)]);
  expect(toOwner).toContain("owner@example.com");
  expect(toOwner).not.toContain("guest@example.com");
  expect(toGuest).toContain("guest@example.com");
  expect(toGuest).not.toContain("owner@example.com");
});

it("the owner sees whose user data stays, but no longer the email of a guest who left", async () => {
  const owner = await signInAlone();
  const guest = await signInAlone({ name: "Gil", email: "gil@example.com" });
  const diorama = await publishTestPage(storage(), owner);
  await addGuest(diorama.id, guest, "viewer");
  const path = `data/users/${typeId("usr", guest.id)}/note`;
  await actingAs(guest).data.write(diorama.id, {
    writes: [{ op: "set", path, data: {}, ifVersion: null }],
  });
  const { data, sharing } = actingAs(owner);
  const area = { userId: guest.id, name: "Gil", documents: 1 };

  await expect(data.listPrivateAreas(diorama.id)).resolves.toMatchObject({
    areas: [{ ...area, email: "gil@example.com" }],
  });

  await sharing.removeGuest(diorama.id, guest.id);
  await expect(data.listPrivateAreas(diorama.id)).resolves.toMatchObject({
    areas: [{ ...area, email: undefined }],
  });
});
