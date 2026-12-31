import { setTimeout } from "node:timers/promises";

import { authorize } from "@diorama-server/core/auth/authorization";
import { isOwnedBy } from "@diorama-server/core/auth/diorama-owner";
import { type OrgMember, orgUserOf, type Principal } from "@diorama-server/core/auth/principal";
import {
  type DioramaForMember,
  lookupScopes,
  type LookupScope,
} from "@diorama-server/core/dioramas/diorama-store";
import { proposalRateLimit } from "@diorama-server/core/sharing/proposal-service";
import { personSearchLimit } from "@diorama-server/core/sharing/sharing-service";
import {
  accessTo,
  createTestGrant,
  createTestOrg,
  createTestServices,
  nextMillisecond,
  endMembership,
  everyoneWith,
  personWith,
  publishTestPage,
  shareDiorama,
  signInTestMember,
} from "@diorama-server/core/testing";
import type { DocumentData } from "@diorama-server/protocol/data";
import { beforeAll, describe, expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const signIn = async (orgId: string, subject: string) =>
  signInTestMember(storage(), orgId, { subject });

const setUpOrg = async () => {
  const orgId = await createTestOrg(storage());
  const [owner, bob, carol] = await Promise.all([
    signIn(orgId, "owner"),
    signIn(orgId, "bob"),
    signIn(orgId, "carol"),
  ]);
  const diorama = await publishTestPage(storage(), owner);
  return { orgId, owner, bob, carol, diorama };
};

const sharingAs = (principal: Principal) => createTestServices(storage()).sharingFor(principal);

const commentsAs = (principal: Principal) =>
  createTestServices(storage()).commentsFor({ principal });

const dioramasAs = (principal: Principal) => createTestServices(storage()).dioramasFor(principal);

const files = [{ path: "index.html", sha256: "1", size: 0, contentType: "text/html" }];
const notFound = { outcome: "not-found" };
const forbidden = (role: string, minimumRole: string) => ({
  outcome: "forbidden",
  role,
  minimumRole,
});

describe("the database refuses", () => {
  let setting: Awaited<ReturnType<typeof setUpOrg>>;
  let unsharedId: string;
  let otherOrgId: string;
  let outsider: OrgMember;

  beforeAll(async () => {
    setting = await setUpOrg();
    unsharedId = (await publishTestPage(storage(), setting.owner)).id;
    otherOrgId = await createTestOrg(storage());
    outsider = await signIn(otherOrgId, "outsider");
    await shareDiorama(storage(), setting.owner, setting.diorama.id, [
      personWith("viewer", setting.bob),
      everyoneWith("viewer"),
    ]);
  });

  it.each([
    ["another org's person", "foreign-key", () => ({ userId: outsider.id })],
    [
      "an entry that names another org",
      "foreign-key",
      () => ({ orgId: otherOrgId, userId: outsider.id }),
    ],
    [
      "everyone in another org",
      "foreign-key",
      () => ({ dioramaId: unsharedId, subject: "everyone", orgId: otherOrgId, userId: null }),
    ],
    ["a second entry for a person", "unique", () => ({ userId: setting.bob.id, role: "editor" })],
    [
      "a second entry for everyone",
      "unique",
      () => ({ subject: "everyone", userId: null, role: "editor" }),
    ],
    ["the owner role", "check", () => ({ role: "owner" })],
    ["a person without an id", "check", () => ({ userId: null })],
    ["everyone with an id", "check", () => ({ subject: "everyone" })],
  ] as const)("%s", async (_, refusal, change) => {
    const entry = {
      dioramaId: setting.diorama.id,
      orgId: setting.orgId,
      subject: "person",
      userId: setting.carol.id,
      role: "viewer",
      ...change(),
    };
    await expect(storage().rows.insert("dioramaAccess", entry)).rejects.toSatisfy(
      (error) => storage().refusalIn(error) === refusal,
    );
  });
});

it("saving a list keeps who granted the entries that stay the same, and when", async () => {
  const { owner, bob, carol, diorama } = await setUpOrg();
  const sharing = sharingAs(owner);
  await sharing.save(diorama.id, {
    baseVersion: 0,
    entries: [personWith("viewer", bob), personWith("viewer", carol), everyoneWith("viewer")],
  });
  const longAgo = Temporal.Instant.from("2026-01-01T00:00:00Z");
  await storage().rows.update(
    "dioramaAccess",
    { dioramaId: diorama.id },
    { grantedAt: longAgo, grantedBy: null },
  );

  const saved = await sharing.save(diorama.id, {
    baseVersion: 1,
    entries: [personWith("editor", carol), everyoneWith("viewer")],
  });
  if (saved.outcome !== "saved") throw new Error(saved.outcome);

  const shared = await sharing.get(diorama.id);
  if (shared.outcome !== "read") throw new Error(shared.outcome);
  expect(shared.version).toBe(saved.version);
  expect(shared.entries).toHaveLength(2);
  const [changed, everyone] = shared.entries;
  expect(everyone).toMatchObject({ subject: { kind: "everyone" }, grantedBy: undefined });
  expect(everyone?.grantedAt.equals(longAgo)).toBe(true);
  expect(changed).toMatchObject({
    subject: { kind: "person", userId: carol.id },
    role: "editor",
    grantedBy: owner.id,
  });
  expect(changed?.grantedAt.equals(longAgo)).toBe(false);
});

it("refuses a list based on an old version, or with people it can't name", async () => {
  const { owner, bob, diorama } = await setUpOrg();
  const outsider = await signIn(await createTestOrg(storage()), "outsider");
  const sharing = sharingAs(owner);
  const save = async (
    baseVersion: number,
    entries: Parameters<typeof sharing.save>[1]["entries"],
  ) => sharing.save(diorama.id, { baseVersion, entries });

  const results = await Promise.all([
    save(0, [personWith("viewer", bob)]),
    save(0, [personWith("editor", bob)]),
  ]);
  expect(results.map(({ outcome }) => outcome).toSorted()).toStrictEqual(["conflict", "saved"]);
  await expect(save(1, [personWith("viewer", outsider)])).resolves.toStrictEqual({
    outcome: "not-members",
    userIds: [outsider.id],
  });
  await expect(
    save(1, [personWith("viewer", bob), personWith("editor", bob)]),
  ).resolves.toMatchObject({ outcome: "invalid" });
  await expect(save(1, [personWith("viewer", owner)])).resolves.toMatchObject({
    outcome: "invalid",
  });
});

it("a person's entry ends with their membership and doesn't come back with them", async () => {
  const { orgId, owner, bob, diorama } = await setUpOrg();
  await shareDiorama(storage(), owner, diorama.id, [personWith("editor", bob)]);
  const shared = await sharingAs(owner).get(diorama.id);
  if (shared.outcome !== "read") throw new Error(shared.outcome);
  await endMembership(storage(), orgUserOf(bob));
  await expect(dioramasAs(bob).view(diorama.id)).resolves.toBeUndefined();

  const returned = await signIn(orgId, "bob");
  expect(returned.id).toBe(bob.id);
  await expect(dioramasAs(returned).view(diorama.id)).resolves.toBeUndefined();

  const listReadBefore = { baseVersion: shared.version, entries: [personWith("editor", bob)] };
  await expect(sharingAs(owner).save(diorama.id, listReadBefore)).resolves.toMatchObject({
    outcome: "conflict",
  });
});

const searchAs = async (person: Principal, dioramaId: string, count = 1) =>
  sharingAs(person).findPeople(
    dioramaId,
    Array.from({ length: count }, (_, index) => `nobody-${index}@example.com`),
  );

describe("finding people by email", () => {
  it("finds every member with each email, whatever its case, and nobody else", async () => {
    const { orgId, owner, diorama } = await setUpOrg();
    const partials = ["robin", "robin@example.co", "%@example.com", ""];
    const named = { name: "Robin", email: "Robin@Example.com" };
    const first = await signInTestMember(storage(), orgId, { subject: "robin-1", ...named });
    await nextMillisecond();
    const second = await signInTestMember(storage(), orgId, {
      subject: "robin-2",
      name: "Robin",
      email: "robin@example.com",
      emailVerified: true,
    });
    const jo = await signInTestMember(storage(), orgId, { subject: "jo", email: "jo@example.com" });
    const former = await signInTestMember(storage(), orgId, { subject: "robin-3", ...named });
    await endMembership(storage(), orgUserOf(former));
    await signInTestMember(storage(), await createTestOrg(storage()), {
      subject: "robin-4",
      ...named,
    });

    const found = await sharingAs(owner).findPeople(diorama.id, [
      ...partials,
      "ROBIN@example.com",
      "jo@example.com",
    ]);
    if (found.outcome !== "found") throw new Error(found.outcome);
    expect(found.matches).toMatchObject([
      ...partials.map((email) => ({ email, people: [] })),
      {
        email: "ROBIN@example.com",
        people: [
          { userId: first.id, emailVerified: false },
          { userId: second.id, emailVerified: true },
        ],
      },
      { email: "jo@example.com", people: [{ userId: jo.id }] },
    ]);
  });

  it("each person searches a limited number of times", async () => {
    const { orgId, bob } = await setUpOrg();
    const owner = await signIn(orgId, "searcher");
    const diorama = await publishTestPage(storage(), owner);
    const { id: bobsDiorama } = await publishTestPage(storage(), bob);

    const searches = await Promise.all(
      Array.from({ length: personSearchLimit.count + 1 }, async () => searchAs(owner, diorama.id)),
    );
    expect(searches.filter(({ outcome }) => outcome === "rate-limited")).toHaveLength(1);
    await expect(searchAs(bob, bobsDiorama)).resolves.toMatchObject({ outcome: "found" });
  });

  it("counts each email, and a search that doesn't fit uses up nothing", async () => {
    const owner = await signIn(await createTestOrg(storage()), "counted-searcher");
    const diorama = await publishTestPage(storage(), owner);
    const { count } = personSearchLimit;
    const outcomeOf = async (emails: number) => (await searchAs(owner, diorama.id, emails)).outcome;
    await expect(outcomeOf(count + 1)).resolves.toBe("rate-limited");
    await expect(outcomeOf(count - 2)).resolves.toBe("found");
    await expect(outcomeOf(3)).resolves.toBe("rate-limited");
    await expect(outcomeOf(2)).resolves.toBe("found");
    await expect(outcomeOf(1)).resolves.toBe("rate-limited");
  });
});

const ids = (found: { id: string }[]) => found.map(({ id }) => id).toSorted();

describe("listing agrees with authorize", () => {
  const sharedRoles = [undefined, "viewer", "commenter", "editor"] as const;
  const people: Record<string, OrgMember> = {};
  const dioramaIds: string[] = [];

  beforeAll(async () => {
    const [orgId, otherOrgId] = await Promise.all([
      createTestOrg(storage()),
      createTestOrg(storage()),
    ]);
    const [someone, member, leaver, guest, outsider] = await Promise.all([
      signIn(orgId, "someone"),
      signIn(orgId, "member"),
      signIn(orgId, "leaver"),
      signIn(otherOrgId, "guest"),
      signIn(otherOrgId, "outsider"),
    ]);
    Object.assign(people, { member, leaver, guest, outsider });

    const combinations = [someone, member, leaver].flatMap((owner) =>
      sharedRoles.flatMap((ownRole) =>
        sharedRoles.flatMap((everyoneRole) =>
          [false, true].flatMap((archived) =>
            [false, true].map((deleted) => ({
              guestRole: ownRole === "editor" ? undefined : ownRole,
              owner,
              ownRole,
              everyoneRole,
              archived,
              deleted,
            })),
          ),
        ),
      ),
    );
    await Promise.all(
      combinations.map(async ({ owner, ownRole, guestRole, everyoneRole, archived, deleted }) => {
        const { id } = await publishTestPage(storage(), owner);
        dioramaIds.push(id);
        const now = Temporal.Now.instant();
        await storage().rows.update(
          "dioramas",
          { id },
          { archivedAt: archived ? now : null, deletedAt: deleted ? now : null },
        );
        const entries = [
          { subject: "person" as const, userId: member.id, role: ownRole },
          { subject: "person" as const, userId: leaver.id, role: ownRole },
          { subject: "everyone" as const, userId: null, role: everyoneRole },
        ].flatMap(({ subject, userId, role }) =>
          role === undefined ? [] : [{ dioramaId: id, orgId, subject, userId, role }],
        );
        if (entries.length > 0) await storage().rows.insert("dioramaAccess", ...entries);
        if (guestRole !== undefined) {
          await storage().rows.insert(
            "guestAccess",
            ...[member, leaver, guest].map(({ id: userId }) => ({
              dioramaId: id,
              userId,
              role: guestRole,
            })),
          );
        }
        await storage().rows.insert(
          "dioramaPins",
          ...[member, leaver, guest].map(({ id: userId }) => ({ dioramaId: id, userId })),
        );
      }),
    );
    await endMembership(storage(), orgUserOf(leaver));
  });

  it.each(["member", "leaver", "guest", "outsider"])("for the %s", async (name) => {
    const person = people[name];
    if (!person) throw new Error(`Nobody is the ${name}`);
    const store = storage().dioramas;
    const limit = dioramaIds.length;
    const listed = async (scope: LookupScope, archived: boolean) =>
      store.listVisibleTo(person, { limit, after: undefined, terms: [], archived, scope });
    const live = await Promise.all(dioramaIds.map(async (id) => store.getDiorama(id, person)));
    const readable = live.filter(
      (diorama) => authorize(person, "read", diorama).outcome === "allowed",
    );
    const entries =
      name === "guest"
        ? await storage().rows.find("guestAccess", { userId: person.id })
        : await storage().rows.find("dioramaAccess", { subject: "person", userId: person.id });
    const ownEntries = new Set(entries.map((entry) => entry["dioramaId"]));
    const isIn: Record<LookupScope, (diorama: DioramaForMember) => boolean> = {
      direct: (diorama) => isOwnedBy(diorama, person.id) || ownEntries.has(diorama.id),
      owned: (diorama) => isOwnedBy(diorama, person.id),
      shared: (diorama) => !isOwnedBy(diorama, person.id) && ownEntries.has(diorama.id),
      everyone: (diorama) => !isIn.direct(diorama),
      all: () => true,
    };
    const expected = (scope: LookupScope, archived: boolean) =>
      ids(
        readable
          .filter((diorama) => diorama !== undefined)
          .filter((diorama) => isIn[scope](diorama) && diorama.archived === archived),
      );

    expect(readable.length > 0).toBe(name === "member" || name === "guest");
    for (const archived of [false, true]) {
      for (const scope of lookupScopes) {
        expect(ids(await listed(scope, archived)), scope).toStrictEqual(expected(scope, archived));
      }
    }
    expect(ids(await store.listPinnedBy(person, limit))).toStrictEqual(
      [...expected("direct", false), ...expected("everyone", false)].toSorted(),
    );

    const deleted = await Promise.all(
      dioramaIds.map(async (id) => store.getDeletedDiorama(id, person)),
    );
    const restorable = deleted.filter(
      (diorama) => authorize(person, "restore", diorama).outcome === "allowed",
    );
    expect(ids(await store.listRestorableBy(person, { limit }))).toStrictEqual(
      ids(restorable.filter((diorama) => diorama !== undefined)),
    );
  });
});

it("pages through owned and shared dioramas in one order, each once", async () => {
  const { owner, bob, diorama } = await setUpOrg();
  const shared = [diorama, await publishTestPage(storage(), owner)];
  for (const { id } of shared) {
    await shareDiorama(storage(), owner, id, [personWith("viewer", bob)]);
  }
  const owned = [await publishTestPage(storage(), bob), await publishTestPage(storage(), bob)];
  await storage().rows.update("dioramas", {}, { updatedAt: Temporal.Now.instant() });

  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await dioramasAs(bob).list({ limit: 1, cursor });
    if (page.outcome !== "listed") throw new Error(page.outcome);
    seen.push(...page.dioramas.map(({ id }) => id));
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  expect(seen).toStrictEqual(
    [...shared, ...owned]
      .map(({ id }) => id)
      .toSorted()
      .toReversed(),
  );
});

it("commenters resolve the threads they started, and editors any", async () => {
  const { owner, bob, carol, diorama } = await setUpOrg();
  await shareDiorama(storage(), owner, diorama.id, [
    personWith("commenter", bob),
    personWith("editor", carol),
  ]);
  const start = async (principal: Principal) => {
    const created = await commentsAs(principal).create(diorama.id, { body: "Check this" });
    if (created.outcome !== "created") throw new Error(created.outcome);
    return created.id;
  };
  const [bobs, owners] = [await start(bob), await start(owner)];

  await expect(commentsAs(bob).resolve(owners, true)).resolves.toStrictEqual(
    forbidden("commenter", "editor"),
  );
  await expect(commentsAs(bob).resolve(bobs, true)).resolves.toStrictEqual({ outcome: "changed" });
  await expect(commentsAs(carol).resolve(owners, true)).resolves.toStrictEqual({
    outcome: "changed",
  });

  await shareDiorama(storage(), owner, diorama.id, [everyoneWith("viewer")]);
  await expect(commentsAs(bob).resolve(bobs, false)).resolves.toStrictEqual(
    forbidden("viewer", "commenter"),
  );
});

it("an editor's version of an archived diorama leaves it archived, and the owner's doesn't", async () => {
  const { owner, bob, diorama } = await setUpOrg();
  await shareDiorama(storage(), owner, diorama.id, [personWith("editor", bob)]);
  await dioramasAs(owner).setArchived(diorama.id, true);
  const publish = async (principal: Principal, baseVersionId: string) => {
    const published = await dioramasAs(principal).publishChanges({
      dioramaId: diorama.id,
      baseVersionId,
      files: [{ path: "index.html", content: new TextEncoder().encode("<title>New</title>") }],
    });
    if (published.outcome !== "published") throw new Error(published.outcome);
    return published;
  };

  const editors = await publish(bob, diorama.currentVersion.id);
  expect(editors).toMatchObject({ diorama: { archived: true }, unarchived: false });
  await expect(
    storage().rows.find("dioramaVersions", { id: editors.diorama.currentVersion.id }),
  ).resolves.toMatchObject([{ createdBy: bob.id }]);
  await expect(publish(owner, editors.diorama.currentVersion.id)).resolves.toMatchObject({
    diorama: { archived: false },
    unarchived: true,
  });
});

describe("a write whose access was checked before a revocation is refused after it", () => {
  const revocations = [
    ["removed", notFound],
    ["lowered to viewer", forbidden("viewer", "editor")],
    ["out of the org", notFound],
  ] as const;

  const setUpRevoked = async (revocation: (typeof revocations)[number][0]) => {
    const { owner, bob, diorama } = await setUpOrg();
    await shareDiorama(storage(), owner, diorama.id, [personWith("editor", bob)]);
    const started = await commentsAs(bob).create(diorama.id, { body: "Mine" });
    if (started.outcome !== "created") throw new Error(started.outcome);
    const revoke = async () => {
      if (revocation === "out of the org") return endMembership(storage(), orgUserOf(bob));
      return shareDiorama(
        storage(),
        owner,
        diorama.id,
        revocation === "removed" ? [] : [personWith("viewer", bob)],
      );
    };
    await revoke();
    return { owner, bob, diorama, threadId: started.id };
  };

  it.each(revocations)("when the editor is %s", async (revocation, refusal) => {
    const { bob, diorama, threadId } = await setUpRevoked(revocation);
    const versionId = diorama.currentVersion.id;
    const commentRefusal =
      refusal.outcome === "forbidden" ? forbidden("viewer", "commenter") : notFound;
    const commentStore = storage().comments;

    await expect(
      storage().dioramas.publishVersion(accessTo(bob, "publish", diorama, ["editor"]), {
        baseVersionId: versionId,
        page: {},
        dataRules: [],
        files,
        resolves: undefined,
      }),
    ).resolves.toStrictEqual(refusal);
    await expect(
      commentStore.create(
        accessTo(bob, "comment", diorama, ["editor"]),
        {
          versionId,
          threadId: undefined,
          agent: undefined,
          viaApp: undefined,
          body: "Late",
          anchor: undefined,
        },
        { count: 10, since: Temporal.Now.instant().subtract({ minutes: 1 }) },
      ),
    ).resolves.toStrictEqual(commentRefusal);
    await expect(
      commentStore.setResolved(
        accessTo(bob, "resolve_comment", diorama, ["editor"]),
        threadId,
        true,
      ),
    ).resolves.toStrictEqual(commentRefusal);
    await expect(
      commentStore.delete(accessTo(bob, "comment", diorama, ["editor"]), threadId),
    ).resolves.toStrictEqual(commentRefusal);
    await expect(storage().rows.find("comments", { dioramaId: diorama.id })).resolves.toMatchObject(
      [{ id: threadId, resolvedAt: null }],
    );
  });

  it.each(["removed", "out of the org"] as const)(
    "when the reader is %s, for copies and page data too",
    async (revocation) => {
      const { bob, diorama } = await setUpRevoked(revocation);
      const dataRules = [{ path: "votes", read: "viewer", write: "viewer" }] as const;
      await storage().rows.update("dioramaVersions", { dioramaId: diorama.id }, { dataRules });
      const data: DocumentData = { choice: 1 };

      await expect(
        storage().dioramas.createDiorama({
          id: crypto.randomUUID(),
          orgId: bob.orgId,
          ownerId: bob.id,
          page: {},
          dataRules: [],
          files,
          copiedFrom: accessTo(bob, "read", diorama, ["editor"]),
        }),
      ).resolves.toStrictEqual(notFound);
      await expect(
        storage().contentServer.data.write(
          accessTo(bob, "read", { ...diorama, dataRules: [...dataRules] }, ["editor"]),
          { writes: [{ op: "set", path: "votes/bob", data, ifVersion: null }] },
        ),
      ).resolves.toStrictEqual(notFound);
    },
  );
});

const setUpProposal = async () => {
  const setting = await setUpOrg();
  const { owner, diorama } = setting;
  const grantId = await createTestGrant(storage(), owner);
  const proposals = createTestServices(storage()).proposalsFor(owner, {
    id: grantId,
    sharesFromChat: false,
  });
  await storage().rows.update(
    "sharingProposals",
    { proposedBy: owner.id },
    { createdAt: Temporal.Now.instant().subtract({ minutes: 2 }) },
  );
  const proposed = await proposals.propose(diorama.id, [
    { to: { kind: "everyone" }, role: "viewer" },
  ]);
  if (proposed.outcome !== "proposed") throw new Error(proposed.outcome);
  const approve = async (baseVersion: number) =>
    sharingAs(owner).save(diorama.id, {
      baseVersion,
      approvesProposalId: proposed.id,
      entries: [everyoneWith("viewer")],
    });
  const status = async () => proposals.statusOf(diorama.id, proposed.id);
  return { ...setting, grantId, proposals, id: proposed.id, approve, status };
};

describe("sharing proposals", () => {
  it.each([
    ["approves", "approved"],
    ["denies", "denied"],
    ["gets another proposal", "ended"],
  ] as const)("a wait ends as soon as the owner %s", async (answer, status) => {
    const { diorama, proposals, id, approve } = await setUpProposal();
    const waiting = proposals.waitForDecision(diorama.id, id, new AbortController().signal);
    await expect(Promise.race([waiting, setTimeout(500, "waiting")])).resolves.toBe("waiting");

    if (answer === "approves") await approve(0);
    else if (answer === "denies") await proposals.deny(diorama.id, id);
    else await proposals.propose(diorama.id, [{ to: { kind: "everyone" }, role: "commenter" }]);
    await expect(waiting).resolves.toStrictEqual({ outcome: "read", status });
  });

  it("a wait that is given up says that the proposal is still pending", async () => {
    const { diorama, proposals, id } = await setUpProposal();
    await expect(
      proposals.waitForDecision(diorama.id, id, AbortSignal.timeout(300)),
    ).resolves.toStrictEqual({ outcome: "read", status: "pending" });
  });

  it("a decision can still be read after the proposal would have expired", async () => {
    const { id, approve, status } = await setUpProposal();
    await approve(0);
    const [stored] = await storage().rows.find("sharingProposals", { id });
    const later = Temporal.Now.instant().add({ hours: 23 });
    expect(Temporal.Instant.compare(String(stored?.["expiresAt"]), later)).toBe(1);
    await expect(status()).resolves.toMatchObject({ status: "approved" });
  });

  it("a proposal ends no later than its app's access", async () => {
    const { diorama, grantId, proposals } = await setUpProposal();
    const grantEnds = Temporal.Now.instant().add({ minutes: 5 }).round("millisecond");
    await storage().rows.update("grants", { id: grantId }, { expiresAt: grantEnds });
    const proposed = await proposals.propose(diorama.id, [
      { to: { kind: "everyone" }, role: "viewer" },
    ]);
    if (proposed.outcome !== "proposed") throw new Error(proposed.outcome);
    const [stored] = await storage().rows.find("sharingProposals", { id: proposed.id });
    expect(String(stored?.["expiresAt"])).toBe(String(grantEnds));
  });

  it("a person's apps can only propose so often", async () => {
    const { diorama, proposals, id, status } = await setUpProposal();
    const again = async () =>
      proposals.propose(diorama.id, [{ to: { kind: "everyone" }, role: "viewer" }]);
    for (let count = 1; count < proposalRateLimit.count; count += 1) {
      await expect(again()).resolves.toMatchObject({ outcome: "proposed" });
    }
    await expect(again()).resolves.toStrictEqual({ outcome: "rate-limited" });
    await expect(status()).resolves.toMatchObject({ status: "ended" });
    const past = Temporal.Now.instant().subtract({ minutes: 2 });
    await storage().rows.update("sharingProposals", { id }, { createdAt: past });
    await expect(again()).resolves.toMatchObject({ outcome: "proposed" });
  });

  it("one of several simultaneous answers wins", async () => {
    const { owner, diorama, id, approve, status } = await setUpProposal();
    const answers = await Promise.all([
      approve(0),
      approve(0),
      sharingAs(owner).denyProposal(diorama.id, id),
    ]);
    const won = answers.filter(({ outcome }) => outcome === "saved" || outcome === "decided");
    expect(won).toHaveLength(1);
    await expect(status()).resolves.toStrictEqual({
      outcome: "read",
      status: won[0]?.outcome === "saved" ? "approved" : "denied",
    });
  });

  it("approving access that is already there still answers the proposal", async () => {
    const { owner, diorama, approve, status } = await setUpProposal();
    await shareDiorama(storage(), owner, diorama.id, [everyoneWith("viewer")]);
    await expect(approve(1)).resolves.toMatchObject({ outcome: "saved", version: 1 });
    await expect(status()).resolves.toMatchObject({ status: "approved" });
  });

  it.each(["expires", "loses its app", "is another diorama's"] as const)(
    "a proposal that %s can't be approved",
    async (end) => {
      const { owner, diorama, grantId, id, approve, status } = await setUpProposal();
      if (end === "expires") {
        const past = Temporal.Now.instant().subtract({ minutes: 1 });
        await storage().rows.update("sharingProposals", { id }, { expiresAt: past });
      } else if (end === "loses its app") {
        await storage().rows.delete("grants", { id: grantId });
      } else {
        const other = await publishTestPage(storage(), owner);
        await storage().rows.update("sharingProposals", { id }, { dioramaId: other.id });
      }
      await expect(approve(0)).resolves.toStrictEqual({ outcome: "proposal-ended" });
      await expect(status()).resolves.toMatchObject({ status: "ended" });
      await expect(sharingAs(owner).get(diorama.id)).resolves.toMatchObject({ entries: [] });
      await storage().sharingProposals.deleteExpired();
      await expect(storage().rows.find("sharingProposals", { id })).resolves.toHaveLength(
        end === "is another diorama's" ? 1 : 0,
      );
    },
  );
});
