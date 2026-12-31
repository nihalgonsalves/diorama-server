import { type OrgMember, type OrgRole, orgUserOf } from "@diorama-server/core/auth/principal";
import { locationOf } from "@diorama-server/core/content/file-store";
import type { DataRules } from "@diorama-server/core/data/data-rules";
import {
  accessTo,
  createTestOrg,
  createTestServices,
  credentialIssuers,
  issueCredentials,
  personOwner,
  personWith,
  publishTestPage,
  reserveLongAgo,
  shareDiorama,
  signInNow,
  signInTestMember,
} from "@diorama-server/core/testing";
import { and, eq } from "drizzle-orm";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { lockMembers } from "./access.ts";
import { endAccess } from "./accounts.ts";
import { lockUntilTransactionEnds } from "./advisory-locks.ts";
import { sameMembership } from "./columns.ts";
import type { Transaction } from "./database.ts";
import { replaceGroups } from "./member-store.ts";
import {
  commentFeeds,
  comments,
  dioramaAccess,
  dioramas,
  groups,
  memberships,
  orgs,
  spaces,
  storedFiles,
  users,
} from "./schema.ts";
import { usePostgresStorage } from "./test-storage.ts";
import { useTestDatabase, waitForBlockedQuery } from "./testing.ts";

const getDb = useTestDatabase();
const storage = usePostgresStorage(getDb);

const setUp = async (subject = "owner") => {
  const owner = await signInTestMember(storage(), await createTestOrg(storage()), { subject });
  return { owner, diorama: await publishTestPage(storage(), owner) };
};

const startWhileLocked = async <T>(
  lock: (tx: Transaction) => Promise<unknown>,
  start: () => Promise<T>,
) => {
  // Awaiting the query itself would deadlock: it waits for this transaction to end.
  const { started } = await getDb().transaction(async (tx) => {
    await lock(tx);
    const blocked = start();
    await waitForBlockedQuery(getDb());
    return { started: blocked };
  });
  return started;
};

it.each(["entry", "membership"] as const)(
  "a publish is refused even if its editor's %s is still being removed when it begins",
  async (removed) => {
    const { owner, diorama } = await setUp();
    const bob = await signInTestMember(storage(), owner.orgId, { subject: "bob" });
    await shareDiorama(storage(), owner, diorama.id, [personWith("editor", bob)]);

    const publishing = startWhileLocked(
      async (tx) => {
        if (removed === "membership") {
          await tx.delete(memberships).where(sameMembership(memberships, orgUserOf(bob)));
          return;
        }
        await tx.update(dioramas).set({ accessVersion: 2 }).where(eq(dioramas.id, diorama.id));
        await tx.delete(dioramaAccess).where(eq(dioramaAccess.dioramaId, diorama.id));
      },
      async () =>
        storage().dioramas.publishVersion(accessTo(bob, "publish", diorama, ["editor"]), {
          baseVersionId: diorama.currentVersion.id,
          page: {},
          dataRules: [],
          files: [],
          resolves: undefined,
        }),
    );
    await expect(publishing).resolves.toStrictEqual({ outcome: "not-found" });
  },
);

it("a publish is refused even if its publisher's group is still being removed when it begins", async () => {
  const { owner, diorama } = await setUp();
  const bob = await signInTestMember(storage(), owner.orgId, {
    subject: "bob",
    groups: ["design"],
  });
  const [group] = await getDb().select().from(groups).where(eq(groups.orgId, owner.orgId));
  if (!group) throw new Error("The sign-in recorded no group");
  const space = { id: crypto.randomUUID(), orgId: owner.orgId, name: "Handbook" };
  await getDb()
    .insert(spaces)
    .values({ ...space, audience: "group", groupId: group.id });
  await getDb()
    .update(dioramas)
    .set({ ownerId: null, spaceId: space.id })
    .where(eq(dioramas.id, diorama.id));

  const publishing = startWhileLocked(
    async (tx) => {
      const user = orgUserOf(bob);
      await tx.update(memberships).set({ role: "member" }).where(sameMembership(memberships, user));
      await replaceGroups(tx, user, []);
    },
    async () =>
      storage().dioramas.publishVersion(
        accessTo(bob, "publish", { ...diorama, owner: { type: "space", spaceId: space.id } }, [
          "manager",
        ]),
        {
          baseVersionId: diorama.currentVersion.id,
          page: {},
          dataRules: [],
          files: [{ path: "index.html", sha256: "0", size: 0, contentType: "text/html" }],
          resolves: undefined,
        },
      ),
  );
  await expect(publishing).resolves.toStrictEqual({ outcome: "not-found" });
});

const setUpSpace = async () => {
  const orgId = await createTestOrg(storage());
  const signIn = async (subject: string, groupName: string, orgRole: OrgRole = "member") =>
    signInTestMember(storage(), orgId, { subject, groups: [groupName], orgRole });
  const [admin, bob] = [await signIn("admin", "leads", "admin"), await signIn("bob", "design")];
  const audienceOf = async (name: string) => {
    const [group] = await getDb()
      .select()
      .from(groups)
      .where(and(eq(groups.orgId, orgId), eq(groups.name, name)));
    if (!group) throw new Error("The sign-in recorded no group");
    return { type: "group" as const, groupId: group.id };
  };
  const audience = await audienceOf("leads");
  await storage().spaces.createSpace(
    admin,
    crypto.randomUUID(),
    { name: "Handbook", audience: await audienceOf("design") },
    { type: "admin" },
  );
  const [space] = await getDb().select().from(spaces).where(eq(spaces.orgId, orgId));
  if (!space) throw new Error("There is no space");
  const dataRules: DataRules = [{ path: "votes", read: "editor", write: "editor" }];
  const { id, currentVersion } = await publishTestPage(storage(), bob, dataRules);
  await getDb()
    .update(dioramas)
    .set({ ownerId: null, spaceId: space.id })
    .where(eq(dioramas.id, id));
  const facts = { id, orgId, owner: { type: "space", spaceId: space.id } as const, dataRules };
  const access = {
    read: accessTo(bob, "read", facts, ["manager"]),
    comment: accessTo(bob, "comment", facts, ["manager"]),
    publish: accessTo(bob, "publish", facts, ["manager"]),
  };
  const own = await publishTestPage(storage(), bob);
  return {
    admin,
    bobId: bob.id,
    dioramaId: id,
    ownId: own.id,
    moveIn: async () =>
      storage().sharing.moveDiorama(
        accessTo(bob, "move", { id: own.id, orgId, owner: personOwner(bob) }),
        { type: "space", spaceId: space.id },
      ),
    changeAudience: async () =>
      storage().spaces.changeSpace(admin, { spaceId: space.id, audience }),
    writes: {
      "page data write": async () =>
        storage().contentServer.data.write(access.read, {
          writes: [{ op: "set", path: "votes/a", data: { choice: 1 }, ifVersion: null }],
        }),
      publish: async () =>
        storage().dioramas.publishVersion(access.publish, {
          baseVersionId: currentVersion.id,
          page: {},
          dataRules,
          files: [{ path: "index.html", sha256: "0", size: 0, contentType: "text/html" }],
          resolves: undefined,
        }),
      comment: async () =>
        storage().comments.create(
          access.comment,
          {
            versionId: currentVersion.id,
            threadId: undefined,
            agent: undefined,
            viaApp: undefined,
            body: "Hi",
            anchor: undefined,
          },
          { count: 1, since: Temporal.Now.instant() },
        ),
    },
  };
};

describe.each(["page data write", "publish", "comment"] as const)(
  "a %s through a space's old audience",
  (kind) => {
    it("is refused if the change of audience comes first", async () => {
      const { admin, dioramaId, changeAudience, writes } = await setUpSpace();
      const { changing, writing } = await getDb().transaction(async (tx) => {
        // Holds up the change after it takes its locks, when it records its event.
        await tx.select().from(orgs).where(eq(orgs.id, admin.orgId)).for("update");
        const change = changeAudience();
        await waitForBlockedQuery(getDb());
        const write = writes[kind]();
        await waitForBlockedQuery(getDb(), 2);
        return { changing: change, writing: write };
      });
      await expect(changing).resolves.toStrictEqual({ outcome: "saved" });
      await expect(writing).resolves.toStrictEqual({ outcome: "not-found" });
      await expect(getDb().$count(comments, eq(comments.dioramaId, dioramaId))).resolves.toBe(0);
    });

    it("finishes before a change of audience that comes second commits", async () => {
      const { bobId, changeAudience, writes } = await setUpSpace();
      const order: string[] = [];
      const { changing, writing } = await getDb().transaction(async (tx) => {
        // Holds up the write after it takes its locks, when it records its author.
        await tx.select().from(users).where(eq(users.id, bobId)).for("update");
        const write = writes[kind]().finally(() => order.push("write"));
        await waitForBlockedQuery(getDb());
        const change = changeAudience().finally(() => order.push("change"));
        await waitForBlockedQuery(getDb(), 2);
        return { changing: change, writing: write };
      });
      await expect(writing).resolves.not.toMatchObject({ outcome: "not-found" });
      await expect(changing).resolves.toStrictEqual({ outcome: "saved" });
      expect(order).toStrictEqual(["write", "change"]);
    });
  },
);

describe("moving into a space while its audience changes", () => {
  it("is refused if the change comes first", async () => {
    const { admin, bobId, ownId, moveIn, changeAudience } = await setUpSpace();
    const { changing, moving } = await getDb().transaction(async (tx) => {
      // Holds up the change after it locks the space, when it records its event.
      await tx.select().from(orgs).where(eq(orgs.id, admin.orgId)).for("update");
      const change = changeAudience();
      await waitForBlockedQuery(getDb());
      const move = moveIn();
      await waitForBlockedQuery(getDb(), 2);
      return { changing: change, moving: move };
    });
    await expect(changing).resolves.toStrictEqual({ outcome: "saved" });
    await expect(moving).resolves.toStrictEqual({ outcome: "space-not-usable" });
    await expect(
      getDb().$count(dioramas, and(eq(dioramas.id, ownId), eq(dioramas.ownerId, bobId))),
    ).resolves.toBe(1);
  });

  it("finishes before a change that comes second, which then covers the diorama", async () => {
    const { ownId, moveIn, changeAudience } = await setUpSpace();
    const order: string[] = [];
    const onChange = vi.fn<() => void>();
    const opened = Promise.withResolvers<undefined>();
    const subscription = storage().changes.subscribe(
      { subjectId: ownId, topic: "access" },
      {
        onChange,
        onOpen: () => {
          opened.resolve(undefined);
        },
      },
    );
    onTestFinished(async () => subscription[Symbol.asyncDispose]());
    await opened.promise;
    const { changing, moving } = await getDb().transaction(async (tx) => {
      // Holds up the move after it locks the space.
      await tx.select().from(dioramas).where(eq(dioramas.id, ownId)).for("update");
      const move = moveIn().finally(() => order.push("move"));
      await waitForBlockedQuery(getDb());
      const change = changeAudience().finally(() => order.push("change"));
      await waitForBlockedQuery(getDb(), 2);
      return { changing: change, moving: move };
    });
    await expect(moving).resolves.toStrictEqual({ outcome: "moved" });
    await expect(changing).resolves.toStrictEqual({ outcome: "saved" });
    expect(order).toStrictEqual(["move", "change"]);
    await vi.waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(2);
    });
  });
});

const signInWithIssuers = async (subject: string) => {
  const { owner: member } = await setUp(subject);
  const signIn = signInNow(member);
  const session = crypto.randomUUID();
  await issueCredentials(storage(), session, signIn);
  const hash = crypto.randomUUID();
  const issuers = credentialIssuers(storage(), hash, signIn, session);
  const openAll = async () => Promise.all(issuers.map(async (issue) => issue()));
  return { member, hash, openAll };
};

describe("a sign-in whose account's access is ending", () => {
  it("opens nothing if the end came first", async () => {
    const { member, openAll } = await signInWithIssuers("ended-first");
    const { opening } = await getDb().transaction(async (tx) => {
      await endAccess(tx, member, { ofSignInsUntil: "now" });
      const started = openAll();
      await waitForBlockedQuery(getDb(), 4);
      return { opening: started };
    });
    const ended = "access-ended-since-sign-in";
    await expect(opening).resolves.toStrictEqual([ended, ended, ended, { type: ended }]);
  });

  it("opens nothing if a deletion came first", async () => {
    const { member, openAll } = await signInWithIssuers("deleted-first");
    const { opening, deleting } = await getDb().transaction(async (tx) => {
      // Holds up the deletion after it deletes the account, when it hides the dioramas.
      await tx.select().from(dioramas).where(eq(dioramas.ownerId, member.id)).for("update");
      const deletion = storage().accountDeletions.request(member.id);
      await waitForBlockedQuery(getDb());
      const started = openAll();
      await waitForBlockedQuery(getDb(), 5);
      return { opening: started, deleting: deletion };
    });
    await deleting;
    const ended = "access-ended-since-sign-in";
    await expect(opening).resolves.toStrictEqual([ended, ended, ended, { type: ended }]);
  });

  it.each([
    {
      name: "end",
      end: async (member: OrgMember) => storage().members.endAccessFromEarlierSignIns(member),
    },
    {
      name: "deletion",
      end: async (member: OrgMember) => storage().accountDeletions.request(member.id),
    },
  ])("loses what it opened if the $name came second", async ({ end }) => {
    const { member, hash, openAll } = await signInWithIssuers(crypto.randomUUID());
    const { opening, ending } = await getDb().transaction(async (tx) => {
      // Holds up the inserts after they lock the account, when they check their membership.
      await tx
        .select()
        .from(memberships)
        .where(sameMembership(memberships, orgUserOf(member)))
        .for("update");
      const started = openAll();
      await waitForBlockedQuery(getDb(), 4);
      const ended = end(member);
      await waitForBlockedQuery(getDb(), 5);
      return { opening: started, ending: ended };
    });
    await expect(opening).resolves.toMatchObject([
      "created",
      "saved",
      "saved",
      { type: "created" },
    ]);
    await ending;

    const { oauth, sessions } = storage();
    await expect(sessions.getSession(hash)).resolves.toBeUndefined();
    await expect(oauth.getAccessToken(hash)).resolves.toBeUndefined();
    await expect(oauth.takePendingConsent(hash)).resolves.toBeUndefined();
    await expect(oauth.takeAuthorizationCode(hash)).resolves.toBeUndefined();
  });
});

it("an account deletion waits for a publish that holds the membership, then hides its diorama", async () => {
  const { owner, diorama } = await setUp();
  const { deleting } = await getDb().transaction(async (tx) => {
    await lockMembers(tx, owner.orgId, [owner.id]);
    await tx.select().from(dioramas).where(eq(dioramas.id, diorama.id)).for("no key update");
    const deletion = storage().accountDeletions.request(owner.id);
    await waitForBlockedQuery(getDb());
    const [blocked] = (
      await getDb().$client.query<{ query: string }>(
        "select query from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()",
      )
    ).rows;
    expect(blocked?.query).toContain('from "memberships"');
    return { deleting: deletion };
  });
  await deleting;
  const [hidden] = await getDb().select().from(dioramas).where(eq(dioramas.id, diorama.id));
  expect(hidden?.deletedAt).not.toBeNull();
});

it("the cleanup leaves a file that an upload is reserving again", async () => {
  const { diorama } = await setUp();
  const { id } = diorama;
  const { dioramas: store } = storage();
  await store.tryReserveStorage(locationOf(diorama), [{ sha256: "reserving", size: 1 }]);
  await reserveLongAgo(storage(), id);
  const hour = Temporal.Duration.from({ hours: 1 });
  await getDb().transaction(async (tx) => {
    await tx
      .update(storedFiles)
      .set({ reservedAt: Temporal.Now.instant() })
      .where(eq(storedFiles.sha256, "reserving"));
    await expect(store.leaseUnusedFiles(hour, hour, 20)).resolves.toMatchObject({
      lease: { files: [] },
    });
  });
  await expect(store.leaseUnusedFiles(hour, hour, 20)).resolves.toMatchObject({ checked: 0 });
});

it("uploads that wait for their personal org's lock leave connections for other orgs", async () => {
  const { owner, diorama } = await setUp("uploader");
  await getDb().update(orgs).set({ kind: "personal" }).where(eq(orgs.id, owner.orgId));
  const other = await setUp("other");

  const { uploads } = await getDb().transaction(async (tx) => {
    await lockUntilTransactionEnds(tx, "org-files", owner.orgId);
    const started = Array.from({ length: 20 }, async (_, index) =>
      storage().dioramas.tryReserveStorage(locationOf(diorama), [
        { sha256: `upload-${index}`, size: 1 },
      ]),
    );
    await waitForBlockedQuery(getDb());
    await expect(
      storage().dioramas.tryReserveStorage(locationOf(other.diorama), [
        { sha256: "other", size: 1 },
      ]),
    ).resolves.toStrictEqual({ outcome: "reserved" });
    return { uploads: Promise.all(started) };
  });

  const outcomes = (await uploads).map(({ outcome }) => outcome);
  expect(new Set(outcomes)).toStrictEqual(new Set(["reserved"]));
});

it("a comment never appears before one with an earlier position", async () => {
  const { owner, diorama } = await setUp();
  const { commentEvents } = storage();
  const create = async (body: string) =>
    storage().comments.create(
      accessTo(owner, "comment", diorama),
      {
        versionId: diorama.currentVersion.id,
        threadId: undefined,
        agent: undefined,
        viaApp: undefined,
        body,
        anchor: undefined,
      },
      { count: 10, since: Temporal.Now.instant().subtract({ minutes: 1 }) },
    );
  let position = 0;
  const readNew = async () => {
    const access = accessTo(owner, "read_comments", diorama);
    const page = await commentEvents.readAfter(access, position, {
      exceptByGrant: crypto.randomUUID(),
      limit: 10,
    });
    ({ position } = page);
    return page.events.map(({ seq }) => seq);
  };

  const { waiting } = await getDb().transaction(async (tx) => {
    await tx.insert(commentFeeds).values({ dioramaId: diorama.id, seq: 1 });
    const started = create("Waits for the position before it");
    await waitForBlockedQuery(getDb());
    await expect(readNew()).resolves.toStrictEqual([]);
    return { waiting: started };
  });
  await expect(waiting).resolves.toMatchObject({ outcome: "created" });
  await create("Next");
  await expect(readNew()).resolves.toStrictEqual([2, 3]);
});

it("deleting a thread waits for a reply that is still being added, and keeps it", async () => {
  const { owner, diorama } = await setUp();
  const bob = await signInTestMember(storage(), owner.orgId, { subject: "bob" });
  const ownerComments = createTestServices(storage()).commentsFor({ principal: owner });
  const thread = await ownerComments.create(diorama.id, { body: "Thread" });
  if (thread.outcome !== "created") throw new Error(`Commenting failed: ${thread.outcome}`);

  const deleted = await startWhileLocked(
    async (tx) =>
      tx.insert(comments).values({
        dioramaId: diorama.id,
        versionId: diorama.currentVersion.id,
        threadId: thread.id,
        authorId: bob.id,
        seq: 2,
        body: "Reply",
      }),
    async () => ownerComments.delete(thread.id),
  );

  expect(deleted).toStrictEqual({ outcome: "deleted" });
  await expect(ownerComments.list(diorama.id, { unresolvedOnly: false })).resolves.toMatchObject({
    threads: [{ type: "deleted", replies: [{ body: "Reply" }] }],
  });
});
