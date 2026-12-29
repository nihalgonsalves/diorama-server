import { type OrgMember, orgUserOf, type Principal } from "@diorama-server/core/auth/principal";
import { createContentReader } from "@diorama-server/core/content/content-access";
import {
  createTestGrant,
  createTestOrg,
  createTestServices,
  discardFiles,
  issueCredentials,
  sessionGrant,
  signInNow,
  signInTestMember,
} from "@diorama-server/core/testing";
import { beforeAll, describe, expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const actingAs = (principal: Principal) => {
  const { dioramasFor, commentsFor, dataFor, contentAccess } = createTestServices(storage());
  return {
    dioramas: dioramasFor(principal),
    comments: commentsFor({ principal }),
    data: dataFor(principal),
    content: contentAccess,
  };
};

const files = [{ path: "index.html", content: new TextEncoder().encode("<title>Plan</title>") }];
const write = { op: "set", path: "tasks/a", data: { done: false }, ifVersion: null } as const;

/** Everything a person has in their org: a live, pinned, commented diorama with data, and a deleted one. */
const furnish = async (principal: OrgMember) => {
  const { dioramas, comments, data } = actingAs(principal);
  const create = async () => {
    const created = await dioramas.create({ files });
    if (created.outcome !== "published") throw new Error(`Publishing failed: ${created.outcome}`);
    return created.diorama;
  };
  const [live, deleted] = [await create(), await create()];
  await dioramas.setPinned(live.id, true);
  await dioramas.delete(deleted.id);
  const comment = await comments.create(live.id, { body: "Check this" });
  if (comment.outcome !== "created") throw new Error(`Commenting failed: ${comment.outcome}`);
  await data.write(live.id, { writes: [write] });
  const oauthGrantId = await createTestGrant(storage(), principal);
  const started = await dioramas.startDraft({
    oauthGrantId,
    dioramaId: live.id,
    empty: false,
  });
  if (started.outcome !== "started") throw new Error(`Starting failed: ${started.outcome}`);
  return { live, deleted, commentId: comment.id, draftId: started.draft.id, oauthGrantId };
};

type Furnished = Awaited<ReturnType<typeof furnish>>;

const ownView = async (principal: Principal, { live }: Furnished) => {
  const { dioramas, comments, data } = actingAs(principal);
  const [listed, deleted, opened, thread, document] = await Promise.all([
    dioramas.list({ limit: 10 }),
    dioramas.listDeleted({ limit: 10 }),
    dioramas.view(live.id),
    comments.list(live.id, { unresolvedOnly: false }),
    data.get(live.id, write.path),
  ]);
  return { listed, deleted, opened, thread, document };
};

describe("orgs are isolated from each other", () => {
  let alice: OrgMember;
  let bob: OrgMember;
  let ofAlice: Furnished;
  let ofBob: Furnished;

  beforeAll(async () => {
    const [acme, other] = await Promise.all([createTestOrg(storage()), createTestOrg(storage())]);
    alice = await signInTestMember(storage(), acme, { subject: "alice" });
    bob = await signInTestMember(storage(), other, { subject: "bob" });
    [ofAlice, ofBob] = [await furnish(alice), await furnish(bob)];
  });

  it("listing and searching show only the caller's own org", async () => {
    for (const [principal, own] of [
      [alice, ofAlice],
      [bob, ofBob],
    ] as const) {
      const { dioramas } = actingAs(principal);
      await expect(dioramas.list({ limit: 10 })).resolves.toMatchObject({
        dioramas: [{ id: own.live.id, orgId: principal.orgId, orgSlug: principal.orgSlug }],
        pinnedDioramas: [{ id: own.live.id }],
      });
      await expect(dioramas.list({ limit: 10, query: "plan" })).resolves.toMatchObject({
        dioramas: [{ id: own.live.id }],
      });
      await expect(dioramas.listDeleted({ limit: 10 })).resolves.toMatchObject({
        dioramas: [{ id: own.deleted.id }],
      });
    }
  });

  // The second case has the owner's own id, so only the org check can refuse it.
  it.each([
    ["a user of another org", () => bob],
    ["the owner's id in another org", () => ({ ...alice, orgId: bob.orgId })],
  ])("%s can't see or change a diorama, its comments or its data", async (_, outsider) => {
    const before = await ownView(alice, ofAlice);
    const { dioramas, comments, data, content } = actingAs(outsider());
    const { live, deleted, commentId } = ofAlice;
    const baseVersionId = live.currentVersion.id;
    const notFound = { outcome: "not-found" };

    const listed = await dioramas.list({ limit: 10 });
    if (listed.outcome !== "listed") throw new Error("Listing failed");
    const shown = [...listed.dioramas, ...(listed.pinnedDioramas ?? [])];
    expect(shown.map(({ id }) => id)).not.toContain(live.id);
    const trash = await dioramas.listDeleted({ limit: 10 });
    if (trash.outcome !== "listed") throw new Error("Listing failed");
    expect(trash.dioramas.map(({ id }) => id)).not.toContain(deleted.id);

    await expect(dioramas.view(live.id)).resolves.toBeUndefined();
    await expect(dioramas.open(live.id)).resolves.toBeUndefined();
    await expect(dioramas.archive(live.id, baseVersionId)).resolves.toBeUndefined();
    await expect(
      dioramas.publishChanges({ dioramaId: live.id, baseVersionId, files }),
    ).resolves.toMatchObject(notFound);
    await expect(
      dioramas.startDraft({
        oauthGrantId: crypto.randomUUID(),
        dioramaId: live.id,
        empty: false,
      }),
    ).resolves.toMatchObject(notFound);
    await expect(dioramas.setPinned(live.id, false)).resolves.toStrictEqual(notFound);
    await expect(dioramas.setArchived(live.id, true)).resolves.toStrictEqual({
      outcome: "not-found",
    });
    await expect(dioramas.delete(live.id)).resolves.toStrictEqual({ outcome: "not-found" });
    await expect(dioramas.getDeleted(deleted.id)).resolves.toBeUndefined();
    await expect(dioramas.restore(deleted.id)).resolves.toStrictEqual({ outcome: "not-found" });
    await expect(dioramas.purge(deleted.id)).resolves.toMatchObject(notFound);

    await expect(comments.list(live.id, { unresolvedOnly: false })).resolves.toBeUndefined();
    await expect(comments.create(live.id, { body: "Hi" })).resolves.toMatchObject(notFound);
    await expect(comments.reply(commentId, "Hi")).resolves.toMatchObject(notFound);
    await expect(comments.resolve(commentId, true)).resolves.toStrictEqual({
      outcome: "not-found",
    });
    await expect(comments.delete(commentId)).resolves.toStrictEqual({ outcome: "not-found" });

    await expect(data.get(live.id, write.path)).resolves.toMatchObject(notFound);
    await expect(data.query(live.id, { collection: "tasks" })).resolves.toMatchObject(notFound);
    await expect(
      data.write(live.id, {
        writes: [{ op: "delete", path: write.path, ifVersion: 1 }],
      }),
    ).resolves.toMatchObject(notFound);

    await expect(
      content.beginAgentOpening(outsider(), {
        dioramaId: live.id,
        oauthGrantId: crypto.randomUUID(),
      }),
    ).resolves.toBeUndefined();
    const { draftId, oauthGrantId } = ofAlice;
    await expect(dioramas.getDraft({ oauthGrantId, draftId })).resolves.toMatchObject({
      outcome: "invalid",
    });
    await expect(
      content.beginAgentOpeningDraft(outsider(), { dioramaId: live.id, draftId, oauthGrantId }),
    ).resolves.toBeUndefined();

    await expect(ownView(alice, ofAlice)).resolves.toStrictEqual(before);
  });

  it("credentials record their user's org, and the database refuses another one", async () => {
    const oauth = storage().oauth;
    const sessions = storage().sessions;
    const hash = crypto.randomUUID();
    const issued = await issueCredentials(storage(), hash, signInNow(alice));
    const foreign = await issueCredentials(
      storage(),
      crypto.randomUUID(),
      { ...signInNow(alice), orgId: bob.orgId },
      hash,
    );
    for (const result of foreign) {
      expect(result.status === "rejected" && storage().refusalIn(result.reason)).toBe(
        "foreign-key",
      );
    }

    expect(issued.map(({ status }) => status)).not.toContain("rejected");
    await expect(sessions.getSession(hash)).resolves.toMatchObject({
      principal: { id: alice.id, orgId: alice.orgId },
    });
    await expect(oauth.getAccessToken(hash)).resolves.toMatchObject({
      principal: { id: alice.id, orgId: alice.orgId },
    });
    await expect(oauth.takeAuthorizationCode(hash)).resolves.toMatchObject(orgUserOf(alice));
    await expect(oauth.takePendingConsent(hash)).resolves.toMatchObject(orgUserOf(alice));
  });

  it("a content grant for another org opens nothing", async () => {
    const reader = createContentReader({
      content: storage().contentServer.content,
      files: discardFiles,
    });
    const host = {
      kind: "version",
      dioramaId: ofAlice.live.id,
      versionId: ofAlice.live.currentVersion.id,
    } as const;
    const grant = await sessionGrant(storage(), alice, ofAlice.live);
    await expect(reader.resolve(grant, host, "index.html")).resolves.toBeDefined();

    const foreign = { ...grant, orgId: bob.orgId };
    await expect(reader.resolve(foreign, host, "index.html")).resolves.toBeUndefined();
    await expect(reader.currentVersionId(foreign, host)).resolves.toBeUndefined();
    await expect(reader.dataAccess(foreign, host)).resolves.toBeUndefined();
  });
});
