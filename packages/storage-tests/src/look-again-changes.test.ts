import { setTimeout as sleep } from "node:timers/promises";

import type { DioramaAction } from "@diorama-server/core/auth/diorama-actions";
import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { ChangeSource } from "@diorama-server/core/changes/change-feed";
import {
  accessTo,
  accessWith,
  createTestOrg,
  createTestServices,
  discardFiles,
  personOwner,
  personWith,
  publishTestPage,
  saveTestGrant,
  shareDiorama,
  signInNow,
  signInTestMember,
} from "@diorama-server/core/testing";
import { expect, it, onTestFinished, vi } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const hour = Temporal.Duration.from({ hours: 1 });

const signIn = async (orgId: string) =>
  signInTestMember(storage(), orgId, {
    subject: crypto.randomUUID(),
    email: `${crypto.randomUUID()}@example.com`,
    emailVerified: true,
  });

const setUp = async () => {
  const [orgId, guestOrgId] = await Promise.all([
    createTestOrg(storage()),
    createTestOrg(storage()),
  ]);
  const [owner, member, guest, stranger] = await Promise.all([
    signIn(orgId),
    signIn(orgId),
    signIn(guestOrgId),
    signIn(guestOrgId),
  ]);
  const { id, currentVersion } = await publishTestPage(storage(), owner);
  await storage().rows.insert("guestAccess", {
    dioramaId: id,
    userId: guest.id,
    role: "viewer",
  });
  const facts = { id, orgId, owner: personOwner(owner) };
  const may = <Action extends DioramaAction>(action: Action) => accessTo(owner, action, facts);
  const mayOnceDeleted = <Action extends DioramaAction>(action: Action) =>
    accessTo(owner, action, { ...facts, deletedAt: Temporal.Now.instant() });
  const publish = async (baseVersionId = currentVersion.id) =>
    storage().dioramas.publishVersion(may("publish"), {
      baseVersionId,
      page: {},
      dataRules: [],
      resolves: undefined,
      files: [{ path: "index.html", sha256: "0", size: 0, contentType: "text/html" }],
    });
  const markDeleted = async () =>
    storage().rows.update("dioramas", { id }, { deletedAt: Temporal.Now.instant() });
  return {
    id,
    orgId,
    facts,
    owner,
    member,
    guest,
    stranger,
    may,
    mayOnceDeleted,
    publish,
    markDeleted,
  };
};

type SetUp = Awaited<ReturnType<typeof setUp>>;
type Person = "owner" | "member" | "guest" | "stranger";
type Heard = `${Person} ${"library" | "account"}` | "org" | "guest's org";

const listen = async (sources: [name: Heard, source: ChangeSource][]) => {
  const heard: Heard[] = [];
  await Promise.all(
    sources.map(async ([name, source]) => {
      const opened = Promise.withResolvers<undefined>();
      const subscription = storage().changes.subscribe(source, {
        onChange: () => heard.push(name),
        onOpen: () => {
          opened.resolve(undefined);
        },
      });
      onTestFinished(async () => subscription[Symbol.asyncDispose]());
      await opened.promise;
    }),
  );
  return heard;
};

const listenToAll = async ({ orgId, ...context }: SetUp) => {
  const people = (["owner", "member", "guest", "stranger"] as const).flatMap(
    (name): [Heard, ChangeSource][] => [
      [`${name} library`, { subjectId: context[name].id, topic: "person-library" }],
      [`${name} account`, { subjectId: context[name].id, topic: "account" }],
    ],
  );
  return listen([
    ["org", { subjectId: orgId, topic: "org-library" }],
    ["guest's org", { subjectId: context.guest.orgId, topic: "org-library" }],
    ...people,
  ]);
};

const openSession = async (person: OrgMember) => {
  const idHash = crypto.randomUUID();
  await storage().sessions.createSession(idHash, signInNow(person), hour);
  return idHash;
};

const connect = async (person: OrgMember) => {
  const hash = crypto.randomUUID();
  await saveTestGrant(storage(), signInNow(person), hash);
  return hash;
};

const rotate = async (connectionHash: string, refreshTokenHash: string) =>
  storage().oauth.rotateRefreshToken(
    { clientId: "client", connectionHash, refreshTokenHash },
    {
      accessTokenHash: crypto.randomUUID(),
      accessTokenTtl: hour,
      refreshTokenHash: crypto.randomUUID(),
    },
    Temporal.Duration.from({ minutes: 1 }),
    { lifetime: hour, startsAgainAt: "each-use" },
  );

const invite = async ({ id, owner }: SetUp) => {
  const tokens: string[] = [];
  const { invitationsFor } = createTestServices(storage(), discardFiles, async ({ token }) => {
    tokens.push(token);
    return "accepted";
  });
  if (!invitationsFor) throw new Error("There are no invitations without an email sender");
  await invitationsFor(owner).invite(id, { emails: ["someone@example.com"], role: "viewer" });
  return async (person: OrgMember) => invitationsFor(person).accept(tokens.at(-1) ?? "");
};

const readAsGuest = ({ guest, facts }: SetUp) =>
  accessWith(guest, "read", facts, { kind: "guest", userId: guest.id, role: "viewer" });

/** Prepares a write, and returns it to run once the test listens. */
type Prepare = (context: SetUp) => Promise<() => Promise<unknown>>;

/** On Durable Objects, each subject has its own socket, so the last write can be heard first. */
const stragglersTime = Temporal.Duration.from({ milliseconds: 100 });

/** Ends with the stranger signing in, to have something to wait for. */
const listenDuring = async (prepare: Prepare) => {
  const context = await setUp();
  const run = await prepare(context);
  const heard = await listenToAll(context);
  await run();
  await openSession(context.stranger);
  await vi.waitFor(() => {
    expect(heard).toContain("stranger account");
  });
  await sleep(stragglersTime.total("milliseconds"));
  return heard;
};

const thenStrangerSignsIn = (heard: Heard[]) => [...heard, "stranger account"].toSorted();

const everyLibrary: Heard[] = ["org", "guest library"];

const heardWrites: [write: string, hears: Heard[], prepare: Prepare][] = [
  [
    "creating",
    ["org"],
    async ({ owner }) =>
      async () =>
        publishTestPage(storage(), owner),
  ],
  [
    "publishing",
    everyLibrary,
    async ({ publish }) =>
      async () =>
        publish(),
  ],
  [
    "archiving",
    everyLibrary,
    async ({ may }) =>
      async () =>
        storage().dioramas.setArchived(may("archive"), true),
  ],
  [
    "deleting",
    everyLibrary,
    async ({ may }) =>
      async () =>
        storage().dioramas.deleteDiorama(may("delete")),
  ],
  [
    "restoring",
    everyLibrary,
    async ({ mayOnceDeleted, markDeleted }) => {
      await markDeleted();
      return async () => storage().dioramas.restoreDiorama(mayOnceDeleted("restore"));
    },
  ],
  [
    "purging",
    everyLibrary,
    async ({ mayOnceDeleted, markDeleted }) => {
      await markDeleted();
      return async () => storage().dioramas.purgeDiorama(mayOnceDeleted("purge"));
    },
  ],
  [
    "sharing with a member",
    everyLibrary,
    async ({ id, owner, member }) =>
      async () =>
        shareDiorama(storage(), owner, id, [personWith("viewer", member)]),
  ],
  [
    "moving into a space",
    everyLibrary,
    async ({ orgId, may }) => {
      const spaceId = crypto.randomUUID();
      await storage().rows.insert("spaces", {
        id: spaceId,
        orgId,
        name: "Handbook",
        audience: "everyone",
        groupId: null,
      });
      return async () => storage().sharing.moveDiorama(may("move"), { type: "space", spaceId });
    },
  ],
  [
    "changing a guest's role",
    everyLibrary,
    async ({ may, guest }) =>
      async () =>
        storage().sharing.setGuestRole(may("share"), guest.id, "commenter"),
  ],
  [
    "removing a guest",
    everyLibrary,
    async ({ may, guest }) =>
      async () =>
        storage().sharing.removeGuest(may("share"), guest.id),
  ],
  [
    "a guest leaving",
    everyLibrary,
    async (context) => async () => storage().sharing.removeOwnAccess(readAsGuest(context)),
  ],
  [
    "accepting an invitation",
    [...everyLibrary, "stranger library"],
    async (context) => {
      const accept = await invite(context);
      return async () => accept(context.stranger);
    },
  ],
  [
    "pinning",
    ["guest library"],
    async (context) => async () => storage().dioramas.setPinned(readAsGuest(context), true),
  ],
  [
    "unpinning",
    ["guest library"],
    async (context) => {
      await storage().dioramas.setPinned(readAsGuest(context), true);
      return async () => storage().dioramas.setPinned(readAsGuest(context), false);
    },
  ],
  [
    "deleting an account",
    [...everyLibrary, "owner account"],
    async ({ owner }) =>
      async () =>
        storage().accountDeletions.request(owner.id),
  ],
  [
    "signing in",
    ["owner account"],
    async ({ owner }) =>
      async () =>
        openSession(owner),
  ],
  [
    "signing out",
    ["owner account"],
    async ({ owner }) => {
      const idHash = await openSession(owner);
      return async () => storage().sessions.deleteSession(idHash);
    },
  ],
  [
    "ending other sessions",
    ["owner account"],
    async ({ owner }) => {
      await Promise.all([openSession(owner), openSession(owner)]);
      return async () => storage().sessions.endSessions(owner.id, { allExceptIdHash: "none" });
    },
  ],
  [
    "connecting an app",
    ["owner account"],
    async ({ owner }) =>
      async () =>
        connect(owner),
  ],
  [
    "an app revoking its grant",
    ["owner account"],
    async ({ owner }) => {
      const accessTokenHash = await connect(owner);
      return async () => storage().oauth.revokeGrant("client", { accessTokenHash });
    },
  ],
  [
    "reusing a refresh token",
    ["owner account"],
    async ({ owner }) => {
      const connection = await connect(owner);
      return async () => rotate(connection, "stolen");
    },
  ],
  [
    "changing an app's permissions",
    ["owner account"],
    async ({ owner }) => {
      await Promise.all([connect(owner), connect(owner)]);
      return async () =>
        storage().oauth.changeClientPermissions(owner.id, "client", { sharesFromChat: true });
    },
  ],
  [
    "disconnecting an app",
    ["owner account"],
    async ({ owner }) => {
      await Promise.all([connect(owner), connect(owner)]);
      return async () => storage().oauth.disconnectClients(owner.id, { clientId: "client" });
    },
  ],
  [
    "ending an account's access",
    ["owner account"],
    async ({ owner }) =>
      async () =>
        storage().members.endAccessFromEarlierSignIns(owner),
  ],
];

it.each(heardWrites)("%s is heard by %j only", async (_write, hears, prepare) => {
  const heard = await listenDuring(prepare);
  await vi.waitFor(() => {
    expect(heard.toSorted()).toStrictEqual(thenStrangerSignsIn(hears));
  });
});

const unheardWrites: [write: string, prepare: Prepare][] = [
  [
    "publishing over a newer version",
    async ({ publish }) =>
      async () =>
        publish(crypto.randomUUID()),
  ],
  [
    "unarchiving what isn't archived",
    async ({ may }) =>
      async () =>
        storage().dioramas.setArchived(may("archive"), false),
  ],
  [
    "moving to where it already is",
    async ({ may }) =>
      async () =>
        storage().sharing.moveDiorama(may("move"), { type: "own-library" }),
  ],
  [
    "deleting again",
    async ({ may, markDeleted }) => {
      await markDeleted();
      return async () => storage().dioramas.deleteDiorama(may("delete"));
    },
  ],
  [
    "restoring or purging what isn't deleted",
    async ({ mayOnceDeleted }) =>
      async () => {
        await storage().dioramas.restoreDiorama(mayOnceDeleted("restore"));
        await storage().dioramas.purgeDiorama(mayOnceDeleted("purge"));
      },
  ],
  [
    "removing someone who isn't a guest",
    async ({ may, stranger }) =>
      async () =>
        storage().sharing.removeGuest(may("share"), stranger.id),
  ],
  [
    "accepting a used invitation",
    async (context) => {
      const accept = await invite(context);
      await accept(context.guest);
      return async () => accept(context.stranger);
    },
  ],
  [
    "pinning again",
    async (context) => {
      await storage().dioramas.setPinned(readAsGuest(context), true);
      return async () => storage().dioramas.setPinned(readAsGuest(context), true);
    },
  ],
  [
    "deleting an account again",
    async ({ owner }) => {
      await storage().accountDeletions.request(owner.id);
      return async () => storage().accountDeletions.request(owner.id);
    },
  ],
  [
    "signing in or connecting after access ended",
    async ({ owner }) => {
      const signedInBefore = signInNow(owner);
      await storage().members.endAccessFromEarlierSignIns(owner);
      return async () => {
        await storage().sessions.createSession(crypto.randomUUID(), signedInBefore, hour);
        await saveTestGrant(storage(), signedInBefore, crypto.randomUUID());
      };
    },
  ],
  [
    "ending sessions and grants that don't exist",
    async ({ owner }) =>
      async () => {
        await storage().sessions.deleteSession(crypto.randomUUID());
        await storage().sessions.endSessions(owner.id, { allExceptIdHash: "none" });
        await storage().oauth.revokeGrant("client", { connectionHash: crypto.randomUUID() });
        await storage().oauth.disconnectClients(owner.id, "all");
        await storage().oauth.changeClientPermissions(owner.id, "client", { sharesFromChat: true });
      },
  ],
  [
    "rotating a refresh token and extending a session",
    async ({ owner }) => {
      const [session, connection] = [await openSession(owner), await connect(owner)];
      return async () => {
        await storage().sessions.extendSession(session, hour);
        await rotate(connection, connection);
      };
    },
  ],
];

it.each(unheardWrites)("%s is not heard", async (_write, prepare) => {
  const heard = await listenDuring(prepare);
  await vi.waitFor(() => {
    expect(heard.toSorted()).toStrictEqual(thenStrangerSignsIn([]));
  });
});
