import { deleteRequestedAccounts } from "@diorama-server/core/auth/delete-requested-accounts";
import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { DataRules } from "@diorama-server/core/data/data-rules";
import { deleteAbandonedFiles } from "@diorama-server/core/dioramas/file-deletions";
import {
  accessWith,
  createMemoryFileStore,
  createTestOrg,
  createTestServices,
  issueCredentials,
  nextMillisecond,
  publishTestPage,
  signInNow,
  signInTestMember,
} from "@diorama-server/core/testing";
import { typeId } from "@diorama-server/core/type-ids";
import { expect, it, vi } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const dataRules: DataRules = [{ path: "votes", read: "viewer", write: "viewer" }];

const signInAlone = async () =>
  signInTestMember(storage(), await createTestOrg(storage(), "personal"), {
    subject: crypto.randomUUID(),
  });

const publish = async (owner: OrgMember) => publishTestPage(storage(), owner, dataRules);

const addGuest = async (dioramaId: string, { id: userId }: OrgMember) =>
  storage().rows.insert("guestAccess", { dioramaId, userId, role: "commenter" });

const actingAs = (principal: OrgMember) => {
  const services = createTestServices(storage());
  return {
    dioramas: services.dioramasFor(principal),
    comments: services.commentsFor({ principal }),
  };
};

const comment = async (
  author: OrgMember,
  { on, replyTo }: { on: { id: string }; replyTo?: string },
) => {
  const created = await actingAs(author).comments.submit(on.id, { body: "Comment", replyTo });
  if (created.outcome !== "created") throw new Error(`Commenting failed: ${created.outcome}`);
  return created.id;
};

const write = async (
  author: OrgMember,
  diorama: Awaited<ReturnType<typeof publish>>,
  path: string,
) =>
  storage().data.write(
    accessWith(
      author,
      "read",
      { ...diorama, dataRules },
      { kind: "guest", userId: author.id, role: "commenter" },
    ),
    { writes: [{ op: "set", path, data: {}, ifVersion: null }] },
  );

const privatePath = ({ id }: OrgMember) => `data/users/${typeId("usr", id)}/note`;

const endRequestsInProgress = async ({ id: userId }: OrgMember) =>
  storage().rows.update(
    "accountDeletions",
    { userId },
    { requestedAt: Temporal.Now.instant().subtract({ hours: 1 }) },
  );

const open = async (principal: OrgMember, { id }: { id: string }) =>
  (await actingAs(principal).dioramas.open(id)) ? "open" : "missing";

it("a request ends what the person signed in to and hides their dioramas", async ({
  onTestFinished,
}) => {
  const { accountDeletions, sessions, oauth, rows, changes } = storage();
  const [person, guest] = await Promise.all([signInAlone(), signInAlone()]);
  const [first, second] = await Promise.all([publish(person), publish(person)]);
  await addGuest(first.id, guest);
  await rows.insert("invitations", {
    tokenHash: "hash",
    dioramaId: first.id,
    email: "someone@example.com",
    foldedEmail: "someone@example.com",
    role: "viewer",
    invitedBy: person.id,
    expiresAt: Temporal.Now.instant().add({ hours: 1 }),
  });
  await issueCredentials(storage(), "before", signInNow(person));
  await issueCredentials(storage(), "guest", signInNow(guest));
  await nextMillisecond();

  const heard: string[] = [];
  await Promise.all(
    (["comments", "versions"] as const).map(async (topic) => {
      const opened = Promise.withResolvers<undefined>();
      const subscription = changes.subscribe(
        { subjectId: first.id, topic },
        {
          onChange: () => heard.push(topic),
          onOpen: () => {
            opened.resolve(undefined);
          },
        },
      );
      onTestFinished(async () => subscription[Symbol.asyncDispose]());
      await opened.promise;
    }),
  );

  await accountDeletions.request(person.id);
  await vi.waitFor(() => {
    expect(heard.toSorted()).toStrictEqual(["comments", "versions"]);
  });

  await expect(sessions.getSession("before")).resolves.toBeUndefined();
  await expect(oauth.getAccessToken("before")).resolves.toBeUndefined();
  await expect(oauth.getAccessToken("guest")).resolves.toBeDefined();
  await expect(open(guest, first)).resolves.toBe("missing");
  await expect(rows.find("invitations", { dioramaId: first.id })).resolves.toStrictEqual([]);
  await expect(open(person, second)).resolves.toBe("missing");
});

it("a person can sign in to a new account at once, which the old sign-in can't use", async () => {
  const { accountDeletions, members, rows } = storage();
  const person = await signInAlone();
  await publish(person);
  await accountDeletions.request(person.id);
  await nextMillisecond();

  const returned = await members.recordSignIn({
    org: { type: "personal" },
    identity: { ...person, emailVerified: false },
    orgRole: "member",
    signedInAt: Temporal.Now.instant(),
  });
  expect(returned.account).toBe("new");
  expect(returned.principal.id).not.toBe(person.id);
  expect(returned.principal.orgId).not.toBe(person.orgId);

  await nextMillisecond();
  const refused = { value: "access-ended-since-sign-in" };
  await expect(issueCredentials(storage(), "old", signInNow(person))).resolves.toMatchObject([
    refused,
    refused,
    refused,
    { value: { type: "access-ended-since-sign-in" } },
  ]);

  await issueCredentials(storage(), "new", signInNow(returned.principal));
  await endRequestsInProgress(person);
  await expect(deleteRequestedAccounts(storage())).resolves.toStrictEqual([]);
  await expect(rows.find("users", { id: person.id })).resolves.toStrictEqual([]);
  await expect(storage().sessions.getSession("new")).resolves.toMatchObject({
    principal: { id: returned.principal.id },
  });
});

it("a sign-in at the same time as a deletion succeeds", async () => {
  const people = await Promise.all(Array.from({ length: 10 }, signInAlone));
  const signedIn = await Promise.all(
    people.map(async (person) => {
      const [recorded] = await Promise.all([
        storage().members.recordSignIn({
          org: { type: "personal" },
          identity: { ...person, emailVerified: false },
          orgRole: "member",
          signedInAt: Temporal.Now.instant(),
        }),
        storage().accountDeletions.request(person.id),
      ]);
      return { recorded, person };
    }),
  );
  for (const { recorded, person } of signedIn) {
    expect(recorded.principal.id === person.id).toBe(recorded.account === "existing");
  }
});

it("deletes nothing of a person who didn't ask", async () => {
  const { accountDeletions, rows } = storage();
  const person = await signInAlone();
  const { id: dioramaId } = await publish(person);
  await expect(deleteRequestedAccounts(storage())).resolves.toStrictEqual([]);
  await accountDeletions.purgeOwnDiorama(person.id, { orgId: person.orgId, dioramaId });
  await accountDeletions.deleteUser(person.id);
  await expect(rows.find("dioramas", { id: dioramaId })).resolves.toHaveLength(1);
  await expect(rows.find("users", { id: person.id })).resolves.toHaveLength(1);
});

it("deletes the account in stages that a crash can interrupt, and keeps other people's work", async () => {
  const { accountDeletions, comments, data, rows } = storage();
  const [person, other] = await Promise.all([signInAlone(), signInAlone()]);
  const [own, others] = await Promise.all([publish(person), publish(other)]);
  await addGuest(own.id, other);
  await addGuest(others.id, person);
  await comment(other, { on: own });
  const answered = await comment(person, { on: others });
  const answer = await comment(other, { on: others, replyTo: answered });
  const othersThread = await comment(other, { on: others });
  await comment(person, { on: others, replyTo: othersThread });
  await write(person, others, "votes/one");
  await write(person, others, privatePath(person));
  await accountDeletions.request(person.id);
  await endRequestsInProgress(person);

  const crash = new Error("Crash");
  const crashing = async () => {
    throw crash;
  };
  const isLeft = async () => ({
    ownDioramas: (await rows.find("dioramas", { ownerId: person.id })).length,
    data: (await rows.find("dioramaContributors", { userId: person.id, kind: "data" })).length,
    comments: (await rows.find("comments", { authorId: person.id })).length,
    users: (await rows.find("users", { id: person.id })).length,
  });
  const runWith = async (broken: Partial<Parameters<typeof deleteRequestedAccounts>[0]>) =>
    deleteRequestedAccounts({ accountDeletions, comments, data, ...broken });

  await expect(
    runWith({ accountDeletions: { ...accountDeletions, purgeOwnDiorama: crashing } }),
  ).resolves.toStrictEqual([crash]);
  await expect(isLeft()).resolves.toStrictEqual({ ownDioramas: 1, data: 1, comments: 2, users: 1 });
  await expect(
    runWith({ accountDeletions: { ...accountDeletions, forgetDataContributor: crashing } }),
  ).resolves.toStrictEqual([crash]);
  await expect(isLeft()).resolves.toStrictEqual({ ownDioramas: 0, data: 1, comments: 2, users: 1 });
  await expect(
    runWith({ comments: { ...comments, eraseForAccountDeletion: crashing } }),
  ).resolves.toStrictEqual([crash, crash]);
  await expect(isLeft()).resolves.toStrictEqual({ ownDioramas: 0, data: 0, comments: 2, users: 1 });
  await expect(
    runWith({ accountDeletions: { ...accountDeletions, deleteUser: crashing } }),
  ).resolves.toStrictEqual([crash]);
  await expect(isLeft()).resolves.toStrictEqual({ ownDioramas: 0, data: 0, comments: 0, users: 1 });
  await expect(runWith({})).resolves.toStrictEqual([]);
  await expect(isLeft()).resolves.toStrictEqual({ ownDioramas: 0, data: 0, comments: 0, users: 0 });

  const threads = await actingAs(other).comments.list(others.id, { unresolvedOnly: false });
  expect(threads?.threads).toMatchObject([
    { id: answered, type: "deleted", replies: [{ id: answer }] },
    { id: othersThread, type: "written", replies: [] },
  ]);
  const manage = accessWith(
    other,
    "read",
    { ...others, dataRules },
    { kind: "member", userId: other.id, sharedRoles: [] },
  );
  await expect(data.get(manage, "votes/one")).resolves.toMatchObject({
    document: { createdBy: { name: null } },
  });
  await expect(rows.find("pageData", { dioramaId: others.id })).resolves.toMatchObject([
    { documents: 1 },
  ]);
});

it("deletes the personal org only once none of its files are left", async () => {
  const { accountDeletions, rows } = storage();
  const person = await signInAlone();
  const files = createMemoryFileStore();
  const dioramas = createTestServices(storage(), files.store).dioramasFor(person);
  const page = { path: "index.html", content: new TextEncoder().encode("<title>Page</title>") };
  const created = await dioramas.create({ files: [page] });
  if (created.outcome !== "published") throw new Error("Publishing failed");
  const dioramaId = created.diorama.id;
  await accountDeletions.request(person.id);
  await endRequestsInProgress(person);
  await expect(deleteRequestedAccounts(storage())).resolves.toStrictEqual([]);

  const orgs = async () => rows.find("orgs", { id: person.orgId });
  await expect(rows.find("users", { id: person.id })).resolves.toStrictEqual([]);
  await expect(orgs()).resolves.toHaveLength(1);
  expect(files.holds(dioramaId)).toBe(true);

  await rows.update(
    "dioramaFilesToDelete",
    { dioramaId },
    { requestedAt: Temporal.Now.instant().subtract({ hours: 1 }) },
  );
  await deleteAbandonedFiles({ dioramas: storage().dioramas, files: files.store });
  await expect(deleteRequestedAccounts(storage())).resolves.toStrictEqual([]);
  expect(files.holds(dioramaId)).toBe(false);
  await expect(orgs()).resolves.toStrictEqual([]);
});

it("an account whose deletion fails doesn't hold up another's", async () => {
  const { accountDeletions, comments, data, rows } = storage();
  const people = await Promise.all([signInAlone(), signInAlone()]);
  const [failing, other] = people;
  await publish(failing);
  for (const person of people) {
    await accountDeletions.request(person.id);
    await endRequestsInProgress(person);
  }
  const crash = new Error("Crash");
  const errors = await deleteRequestedAccounts({
    accountDeletions: {
      ...accountDeletions,
      purgeOwnDiorama: async () => {
        throw crash;
      },
      deleteEmptiedOrgs: async () => {
        throw crash;
      },
    },
    comments,
    data,
  });
  expect(errors).toStrictEqual([crash, crash]);
  await expect(rows.find("users", { id: failing.id })).resolves.toHaveLength(1);
  await expect(rows.find("users", { id: other.id })).resolves.toStrictEqual([]);

  await expect(deleteRequestedAccounts(storage())).resolves.toStrictEqual([]);
  await expect(rows.find("users", { id: failing.id })).resolves.toStrictEqual([]);
});

it("keeps the account until a later run finds nothing left", async () => {
  const { accountDeletions, rows } = storage();
  const [person, other] = await Promise.all([signInAlone(), signInAlone()]);
  const diorama = await publish(other);
  await addGuest(diorama.id, person);
  await Promise.all(Array.from({ length: 3 }, async () => comment(person, { on: diorama })));
  await accountDeletions.request(person.id);
  await endRequestsInProgress(person);

  await expect(deleteRequestedAccounts(storage(), 2)).resolves.toStrictEqual([]);
  await expect(rows.find("users", { id: person.id })).resolves.toHaveLength(1);
  await expect(deleteRequestedAccounts(storage(), 2)).resolves.toStrictEqual([]);
  await expect(rows.find("users", { id: person.id })).resolves.toStrictEqual([]);
});

it("waits for what was in progress when the person asked", async () => {
  const { accountDeletions, rows } = storage();
  const person = await signInAlone();
  await accountDeletions.request(person.id);
  await expect(deleteRequestedAccounts(storage())).resolves.toStrictEqual([]);
  await expect(rows.find("users", { id: person.id })).resolves.toHaveLength(1);
});

it.each([
  { emailVerified: true, verifiedEmail: "person@example.com" },
  { emailVerified: false, verifiedEmail: null },
])(
  "the first request gives the address if it is verified: $emailVerified",
  async ({ emailVerified, verifiedEmail }) => {
    const { accountDeletions } = storage();
    const person = await signInTestMember(storage(), await createTestOrg(storage(), "personal"), {
      subject: crypto.randomUUID(),
      email: "person@example.com",
      emailVerified,
    });
    const requests = await Promise.all([
      accountDeletions.request(person.id),
      accountDeletions.request(person.id),
    ]);
    expect(requests).toHaveLength(2);
    expect(requests).toContainEqual({ outcome: "requested", verifiedEmail });
    expect(requests).toContainEqual({ outcome: "already-requested" });
  },
);
