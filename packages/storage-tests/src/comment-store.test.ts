import type { Principal } from "@diorama-server/core/auth/principal";
import { commentRateLimit } from "@diorama-server/core/comments/comment-service";
import type { StoredComment } from "@diorama-server/core/comments/comment-store";
import type { Diorama } from "@diorama-server/core/dioramas/diorama-store";
import {
  accessTo,
  createTestOrg,
  createTestServices,
  nextMillisecond,
  personWith,
  shareDiorama,
  signInTestMember,
} from "@diorama-server/core/testing";
import type { Anchor } from "@diorama-server/protocol/anchors";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const anchor: Anchor = {
  kind: "text",
  page: "index.html",
  label: '"Quarterly revenue"',
  quote: { exact: "Quarterly revenue", prefix: "The ", suffix: " grew" },
  position: { start: 4, end: 21 },
};

const comments = (principal: Principal, agent?: string) =>
  createTestServices(storage()).commentsFor({
    principal,
    ...(agent !== undefined && { agent: { name: agent, grantId: crypto.randomUUID() } }),
  });

const created = (result: Awaited<ReturnType<ReturnType<typeof comments>["create"]>>) => {
  if (result.outcome !== "created") throw new Error(`Commenting failed: ${result.outcome}`);
  return result.id;
};

const bodyOf = (comment: StoredComment) =>
  comment.type === "deleted" ? "(deleted)" : comment.body;

const publish = async (owner: Principal, base?: Diorama): Promise<Diorama> => {
  const service = createTestServices(storage()).dioramasFor(owner);
  const files = [{ path: "index.html", content: new TextEncoder().encode("<p>page</p>") }];
  const result = await (base
    ? service.publishChanges({ dioramaId: base.id, baseVersionId: base.currentVersion.id, files })
    : service.create({ files }));
  if (result.outcome !== "published") throw new Error(`Publishing failed: ${result.outcome}`);
  return result.diorama;
};

describe("comments", () => {
  let alice: Principal;
  let bob: Principal;

  beforeAll(async () => {
    const orgId = await createTestOrg(storage());
    alice = await signInTestMember(storage(), orgId, { subject: "alice", name: "Alice" });
    bob = await signInTestMember(storage(), orgId, { subject: "bob", name: "Bob" });
  });

  it("threads keep their version and anchor, and replies follow their thread", async () => {
    const first = await publish(alice);
    const threadId = created(
      await comments(alice).create(first.id, { body: "Say which quarter.", anchor }),
    );
    const second = await publish(alice, first);
    await nextMillisecond();
    const pageWide = created(await comments(alice).create(second.id, { body: "Looks good" }));
    created(await comments(alice, "Claude").reply(threadId, "Changed it to Q3."));

    const listed = await comments(alice).list(first.id, { unresolvedOnly: false });
    expect(listed).toMatchObject({
      diorama: { id: first.id, currentVersion: { id: second.currentVersion.id, number: 2 } },
      threads: [
        {
          id: threadId,
          versionNumber: 1,
          anchor,
          author: { id: alice.id, name: "Alice" },
          resolvedAt: undefined,
          replies: [{ body: "Changed it to Q3.", agent: "Claude", author: { name: "Alice" } }],
        },
        { id: pageWide, versionNumber: 2, anchor: undefined, replies: [] },
      ],
    });

    const onFirst = await comments(alice).list(first.id, {
      versionId: first.currentVersion.id,
      unresolvedOnly: false,
    });
    expect(onFirst?.threads.map((thread) => thread.id)).toStrictEqual([threadId]);
  });

  it("resolving hides a thread with its replies from unresolved listings", async () => {
    const diorama = await publish(alice);
    const threadId = created(await comments(alice).create(diorama.id, { body: "Typo" }));
    const replyId = created(await comments(alice).reply(threadId, "Fixed"));

    await expect(comments(alice).resolve(replyId, true)).resolves.toStrictEqual({
      outcome: "not-found",
    });
    await expect(comments(alice).resolve(threadId, true)).resolves.toStrictEqual({
      outcome: "changed",
    });
    const unresolved = await comments(alice).list(diorama.id, { unresolvedOnly: true });
    expect(unresolved?.threads).toStrictEqual([]);
    const all = await comments(alice).list(diorama.id, { unresolvedOnly: false });
    expect(all?.threads[0]?.resolvedAt).toBeDefined();

    await expect(comments(alice).resolve(threadId, false)).resolves.toStrictEqual({
      outcome: "changed",
    });
    const reopened = await comments(alice).list(diorama.id, { unresolvedOnly: true });
    expect(reopened?.threads.map((thread) => thread.replies.length)).toStrictEqual([1]);
  });

  it("watches see every thread as it changes, and others see nothing", async ({
    onTestFinished,
  }) => {
    const diorama = await publish(alice);
    const seen: (string[] | undefined)[] = [];
    const watching = comments(alice).watch(diorama.id, {
      onComments: (listed) => {
        seen.push(
          listed?.threads.map((thread) => `${bodyOf(thread)}${thread.resolvedAt ? " ✓" : ""}`),
        );
      },
      onError: (error) => {
        throw error;
      },
    });
    onTestFinished(async () => watching[Symbol.asyncDispose]());
    await vi.waitFor(() => {
      expect(seen.at(-1)).toStrictEqual([]);
    });

    const threadId = created(await comments(alice).create(diorama.id, { body: "Typo" }));
    await vi.waitFor(() => {
      expect(seen.at(-1)).toStrictEqual(["Typo"]);
    });
    await comments(alice).resolve(threadId, true);
    await vi.waitFor(() => {
      expect(seen.at(-1)).toStrictEqual(["Typo ✓"]);
    });
    await comments(alice).delete(threadId);
    await vi.waitFor(() => {
      expect(seen.at(-1)).toStrictEqual([]);
    });
    await storage().dioramas.deleteDiorama(accessTo(alice, "delete", diorama));
    await vi.waitFor(() => {
      expect(seen.at(-1)).toBeUndefined();
    });

    const refused = Promise.withResolvers<unknown>();
    const bobWatching = comments(bob).watch(diorama.id, {
      onComments: refused.resolve,
      onError: refused.reject,
    });
    onTestFinished(async () => bobWatching[Symbol.asyncDispose]());
    await expect(refused.promise).resolves.toBeUndefined();
  });

  it("a publish resolves its threads only if it publishes, and watchers see it", async ({
    onTestFinished,
  }) => {
    const diorama = await publish(alice);
    const first = created(await comments(alice).create(diorama.id, { body: "First" }));
    await nextMillisecond();
    const second = created(await comments(alice).create(diorama.id, { body: "Second" }));
    const resolved: string[][] = [];
    const watching = comments(alice).watch(diorama.id, {
      onComments: (listed) => {
        resolved.push(
          listed?.threads.filter((thread) => thread.resolvedAt).map((thread) => thread.id) ?? [],
        );
      },
      onError: (error) => {
        throw error;
      },
    });
    onTestFinished(async () => watching[Symbol.asyncDispose]());

    const store = storage().dioramas;
    const publishResolving = async (baseVersionId: string, threadIds: string[]) =>
      store.publishVersion(accessTo(alice, "publish", diorama), {
        baseVersionId,
        page: { title: "Resolving" },
        dataRules: [],
        files: [{ path: "index.html", sha256: "a", size: 1, contentType: "text/html" }],
        resolves: { access: accessTo(alice, "resolve_comment", diorama), threadIds },
      });
    await expect(publishResolving(crypto.randomUUID(), [first])).resolves.toMatchObject({
      outcome: "conflict",
    });
    await expect(comments(alice).list(diorama.id, { unresolvedOnly: true })).resolves.toMatchObject(
      { threads: [{ id: first }, { id: second }] },
    );
    const published = await publishResolving(diorama.currentVersion.id, [first]);
    expect(published.outcome).toBe("published");
    await vi.waitFor(() => {
      expect(resolved.at(-1)).toStrictEqual([first]);
    });

    await comments(alice).delete(second);
    const current = await store.getDiorama(diorama.id, alice);
    await expect(
      publishResolving(current?.currentVersion.id ?? "", [second]),
    ).resolves.toMatchObject({ outcome: "published" });
  });

  it("replies go only to a thread's first comment", async () => {
    const diorama = await publish(alice);
    const threadId = created(await comments(alice).create(diorama.id, { body: "Thread" }));
    const replyId = created(await comments(alice).reply(threadId, "Reply"));

    await expect(comments(alice).reply(replyId, "Nested")).resolves.toMatchObject({
      outcome: "invalid",
    });
  });

  it("another diorama's versions and threads can't be commented on", async () => {
    const diorama = await publish(alice);
    const other = await publish(alice);
    const otherThread = created(await comments(alice).create(other.id, { body: "Elsewhere" }));

    await expect(
      comments(alice).create(diorama.id, {
        versionId: other.currentVersion.id,
        body: "Elsewhere",
      }),
    ).resolves.toStrictEqual({ outcome: "not-found" });
    await expect(
      comments(alice).submit(diorama.id, { body: "Reply", replyTo: otherThread }),
    ).resolves.toStrictEqual({ outcome: "not-found" });
  });

  it("deleting a thread that nobody else replied to deletes its replies", async () => {
    const diorama = await publish(alice);
    const threadId = created(await comments(alice).create(diorama.id, { body: "Thread" }));
    created(await comments(alice).reply(threadId, "Reply"));

    await expect(comments(alice).delete(threadId)).resolves.toStrictEqual({ outcome: "deleted" });
    const rows = await storage().rows.find("comments", { dioramaId: diorama.id });
    expect(rows).toStrictEqual([]);
  });

  const threadWithReplyBy = async (replier: Principal) => {
    const diorama = await publish(alice);
    await shareDiorama(storage(), alice, diorama.id, [personWith("commenter", bob)]);
    const threadId = created(
      await comments(alice, "Claude").create(diorama.id, { body: "Thread", anchor }),
    );
    const replyId = created(await comments(replier).reply(threadId, "Reply"));
    const list = async () =>
      (await comments(alice).list(diorama.id, { unresolvedOnly: false }))?.threads;
    return { diorama, threadId, replyId, list };
  };

  it("a deleted thread keeps its place, without its author or text, while someone else's reply is there", async () => {
    const { diorama, threadId, replyId, list } = await threadWithReplyBy(bob);
    const own = created(await comments(alice).reply(threadId, "Mine"));

    await expect(comments(alice).delete(threadId)).resolves.toStrictEqual({ outcome: "deleted" });
    await expect(list()).resolves.toMatchObject([
      { id: threadId, type: "deleted", anchor: undefined, replies: [{ id: replyId }, { id: own }] },
    ]);
    await expect(storage().rows.find("comments", { id: threadId })).resolves.toMatchObject([
      { authorId: null, body: null, agent: null, agentGrantId: null, anchor: null },
    ]);
    const { events } = await storage().commentEvents.readAfter(
      accessTo(alice, "read_comments", diorama),
      0,
      { exceptByGrant: crypto.randomUUID(), limit: 10 },
    );
    expect(events.map(({ commentId }) => commentId)).toStrictEqual([replyId, own]);

    await expect(comments(alice).delete(threadId)).resolves.toStrictEqual({ outcome: "not-found" });
    await expect(comments(bob).resolve(threadId, true)).resolves.toMatchObject({
      outcome: "forbidden",
    });
    await expect(comments(alice).resolve(threadId, true)).resolves.toStrictEqual({
      outcome: "changed",
    });
    const later = created(await comments(bob).reply(threadId, "Later"));

    await comments(bob).delete(replyId);
    await comments(alice).delete(own);
    await expect(list()).resolves.toMatchObject([{ id: threadId, replies: [{ id: later }] }]);
    await comments(bob).delete(later);
    await expect(list()).resolves.toStrictEqual([]);
  });

  it("erases every comment of someone who lost access, but not other people's replies", async () => {
    const { diorama, threadId, replyId, list } = await threadWithReplyBy(bob);
    const store = storage().comments;
    const alone = created(await comments(bob).create(diorama.id, { body: "Alone" }));
    const answered = created(await comments(bob).create(diorama.id, { body: "Answered" }));
    const answer = created(await comments(alice).reply(answered, "Answer"));
    await shareDiorama(storage(), alice, diorama.id, []);

    await store.eraseForAccountDeletion(bob.id, answer);
    const ids = await store.listIdsBy(bob.id, 100);
    expect(ids).toStrictEqual(expect.arrayContaining([replyId, alone, answered]));
    await expect(store.listIdsBy(bob.id, 1)).resolves.toHaveLength(1);
    for (const id of ids) await store.eraseForAccountDeletion(bob.id, id);

    await expect(store.listIdsBy(bob.id, 100)).resolves.toStrictEqual([]);
    await expect(list()).resolves.toMatchObject([
      { id: threadId, type: "written", replies: [] },
      { id: answered, type: "deleted", replies: [{ id: answer }] },
    ]);

    await store.eraseForAccountDeletion(alice.id, answer);
    await expect(list()).resolves.toMatchObject([{ id: threadId }]);
  });

  it("a reply and the deletion of its thread at the same time never lose the reply", async () => {
    for (let round = 0; round < 10; round += 1) {
      const { threadId, replyId, list } = await threadWithReplyBy(alice);
      const [replied, deleted] = await Promise.all([
        comments(bob).reply(threadId, "At the same time"),
        comments(alice).delete(threadId),
      ]);
      expect(deleted).toStrictEqual({ outcome: "deleted" });
      expect(["created", "not-found"]).toContain(replied.outcome);
      const kept = (await list())?.flatMap((thread) => thread.replies.map(({ id }) => id));
      expect(kept).toStrictEqual(replied.outcome === "created" ? [replyId, replied.id] : []);
    }
  });

  it("comments made at the same time are each read once, in one order", async () => {
    const author = await signInTestMember(storage(), alice.orgId, { subject: "simultaneous" });
    const diorama = await publish(author);
    const access = accessTo(author, "read_comments", diorama);
    const readFrom = async (position: number) =>
      storage().commentEvents.readAfter(access, position, {
        exceptByGrant: crypto.randomUUID(),
        limit: 10,
      });
    const allCreated = new AbortController();
    const creating = Promise.all(
      Array.from({ length: 8 }, async (_, index) =>
        comments(author).create(diorama.id, { body: `Comment ${index}` }),
      ),
    ).finally(() => {
      allCreated.abort();
    });
    const read = [];
    let position = 0;
    while (!allCreated.signal.aborted) {
      const page = await readFrom(position);
      read.push(...page.events);
      position = page.position;
    }
    read.push(...(await readFrom(position)).events);

    expect(read).toStrictEqual((await readFrom(0)).events);
    expect(read.map(({ commentId }) => commentId).toSorted()).toStrictEqual(
      (await creating).map(created).toSorted(),
    );
  });

  it("an author may add only so many comments a minute", async () => {
    const busy = await signInTestMember(storage(), alice.orgId, { subject: "busy" });
    const diorama = await publish(busy);
    const results = [];
    for (let index = 0; index < commentRateLimit.count + 5; index += 1) {
      results.push(await comments(busy).create(diorama.id, { body: `Comment ${index}` }));
    }

    const outcomes = results.map((result) => result.outcome);
    expect(outcomes.filter((outcome) => outcome === "created")).toHaveLength(
      commentRateLimit.count,
    );
    expect(outcomes.filter((outcome) => outcome === "rate-limited")).toHaveLength(5);
  });

  it("a stored anchor that no longer parses is dropped", async () => {
    const diorama = await publish(alice);
    const threadId = created(await comments(alice).create(diorama.id, { body: "Old", anchor }));
    await storage().rows.update("comments", { id: threadId }, { anchor: { kind: "shape" } });

    const listed = await comments(alice).list(diorama.id, { unresolvedOnly: false });
    expect(listed?.threads.find((thread) => thread.id === threadId)).toMatchObject({
      anchor: undefined,
    });
  });
});
