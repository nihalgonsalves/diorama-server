import { setTimeout as sleep } from "node:timers/promises";

import { z } from "zod";

import { type AuthorizedDiorama, authorize, type Standing } from "./auth/authorization.ts";
import type { DioramaAction } from "./auth/diorama-actions.ts";
import type { DioramaOwner } from "./auth/diorama-owner.ts";
import {
  type OrgMember,
  type OrgRole,
  type OrgUser,
  orgUserOf,
  type Principal,
  type SignIn,
  signInOf,
  type UserIdentity,
} from "./auth/principal.ts";
import type { HeldRole, SharedRole } from "./auth/roles.ts";
import type { VersionGrant } from "./content/content-store.ts";
import type { DioramaLocation, FileStore } from "./content/file-store.ts";
import { sha256Hex } from "./crypto/digest.ts";
import type { DataRules } from "./data/data-rules.ts";
import type { DeliveryScheduler } from "./events/delivery-scheduler.ts";
import type { WebhookPorts } from "./events/webhook-deliveries.ts";
import type { Org } from "./orgs/org-store.ts";
import { createServices } from "./services.ts";
import type { SendInvitation } from "./sharing/invitation-service.ts";
import type { AccessEntry } from "./sharing/sharing-store.ts";
import type { Stores } from "./stores.ts";

export type TestTable =
  | "accountDeletions"
  | "accounts"
  | "comments"
  | "dioramaAccess"
  | "dioramaContributors"
  | "dioramaFilesToDelete"
  | "dioramaPins"
  | "dioramaVersions"
  | "dioramas"
  | "drafts"
  | "eventSubscriptions"
  | "emailCounts"
  | "feedbackDetails"
  | "feedbackReports"
  | "grants"
  | "groups"
  | "guestAccess"
  | "invitations"
  | "membershipGroups"
  | "memberships"
  | "orgEvents"
  | "orgPublishes"
  | "orgs"
  | "pageData"
  | "pageDocuments"
  | "sharingProposals"
  | "spaces"
  | "storedFiles"
  | "users";

type RowValues = Record<string, unknown>;

export type TestRows = {
  find: (table: TestTable, where: RowValues) => Promise<RowValues[]>;
  insert: (table: TestTable, ...rows: RowValues[]) => Promise<void>;
  update: (table: TestTable, where: RowValues, set: RowValues) => Promise<void>;
  delete: (table: TestTable, where: RowValues) => Promise<void>;
};

export type Refusal = "foreign-key" | "unique" | "check" | "permission";

export type TestStorage = Stores & {
  /** The stores with only the content server's privileges. */
  contentServer: Pick<Stores, "changes" | "content" | "data"> & {
    run: (statement: string) => Promise<unknown>;
  };
  rows: TestRows;
  refusalIn: (error: unknown) => Refusal | undefined;
};

export const createTestOrg = async ({ rows }: TestStorage, kind: Org["kind"] = "team") => {
  const id = crypto.randomUUID();
  await rows.insert("orgs", { id, slug: id, name: id, kind });
  return id;
};

export const signInTestMember = async (
  { members }: Pick<Stores, "members">,
  orgId: string,
  {
    orgRole = "member",
    ...identity
  }: Partial<UserIdentity> & { subject: string; orgRole?: OrgRole },
) => {
  const { principal } = await members.recordSignIn({
    org: { type: "existing", orgId },
    identity: { issuer: "https://idp.example", emailVerified: false, groups: [], ...identity },
    orgRole,
    signedInAt: Temporal.Now.instant(),
  });
  return principal;
};

export const groupIdOf = async ({ rows }: TestStorage, orgId: string, name: string) => {
  const [group] = await rows.find("groups", { orgId, name });
  return z.string().parse(group?.["id"]);
};

export const signInNow = (principal: OrgMember) =>
  signInOf({ principal, signedInAt: Temporal.Now.instant() });

export const saveTestGrant = async (
  { oauth }: Pick<Stores, "oauth">,
  signIn: SignIn,
  hash: string,
  lifetime = Temporal.Duration.from({ hours: 1 }),
) =>
  oauth.createGrant(
    {
      ...signIn,
      clientId: "client",
      resource: "https://app.example/mcp",
      connectionHash: hash,
      sharesFromChat: false,
      sendsFeedback: true,
      limits: { lifetime, startsAgainAt: "provider-confirmation" },
      maxGrantsPerUser: 10,
    },
    {
      accessTokenHash: hash,
      accessTokenTtl: Temporal.Duration.from({ hours: 1 }),
      refreshTokenHash: hash,
    },
  );

export const credentialIssuers = (
  { oauth, sessions }: Pick<Stores, "oauth" | "sessions">,
  sharedHash: string,
  signIn: SignIn,
  sessionIdHash = sharedHash,
) => {
  const hour = Temporal.Duration.from({ hours: 1 });
  const request = {
    clientId: "client",
    redirectUri: "https://client.example/callback",
    codeChallenge: "challenge",
    resource: "https://app.example/mcp",
  };
  return [
    async () => sessions.createSession(sharedHash, signIn, hour),
    async () =>
      oauth.saveAuthorizationCode(
        sharedHash,
        { ...signIn, request, sharesFromChat: false, sendsFeedback: true },
        hour,
      ),
    async () =>
      oauth.savePendingConsent(
        { idHash: sharedHash, sessionIdHash },
        { ...signIn, request },
        { ttl: hour, maxPerUser: 10 },
      ),
    async () => saveTestGrant({ oauth }, signIn, sharedHash),
  ] as const;
};

export const issueCredentials = async (...credentials: Parameters<typeof credentialIssuers>) => {
  const [session, ...others] = credentialIssuers(...credentials);
  const [created] = await Promise.allSettled([session()]);
  return [created, ...(await Promise.allSettled(others.map(async (issue) => issue())))];
};

export const personOwner = ({ id: userId }: { id: string }): DioramaOwner => ({
  type: "person",
  userId,
});

export const accessWith = <
  Action extends DioramaAction,
  Diorama extends Omit<AuthorizedDiorama, "standing">,
>(
  principal: Principal,
  action: Action,
  diorama: Diorama,
  standing: Standing,
) => {
  const access = authorize(principal, action, { ...diorama, standing });
  if (access.outcome !== "allowed") throw new Error(`Not allowed to ${action}`);
  return access;
};

/** As if `heldRoles` had just been read for `principal`, whatever the database holds now. */
export const accessTo = <
  Action extends DioramaAction,
  Diorama extends Omit<AuthorizedDiorama, "standing">,
>(
  principal: Principal,
  action: Action,
  diorama: Diorama,
  heldRoles: HeldRole[] = [],
) => accessWith(principal, action, diorama, { kind: "member", userId: principal.id, heldRoles });

export const discardDeliveries: DeliveryScheduler = { schedule: async () => undefined };

export const discardWebhooks: WebhookPorts = {
  send: async () => ({ outcome: "at-capacity" }),
  sendVerification: async () => ({ outcome: "at-capacity" }),
  secrets: {
    seal: async (_id, secret) => secret,
    open: async (_id, sealed) => ({ type: "opened", secret: sealed }),
  },
  bodies: { event: () => "", accessEnded: () => "", verification: () => "" },
};

export const discardFiles: FileStore = {
  put: async () => undefined,
  putStream: async () => ({ outcome: "stored" }),
  stream: async () => undefined,
  copy: async () => undefined,
  delete: async () => undefined,
  deleteDiorama: async () => undefined,
};

export const createTestServices = (
  stores: Stores,
  files = discardFiles,
  sendInvitation?: SendInvitation,
) =>
  createServices({
    ...stores,
    files,
    deliveryScheduler: discardDeliveries,
    webhooks: discardWebhooks,
    sendInvitation,
  });

export const shareDiorama = async (
  stores: Stores,
  owner: Principal,
  dioramaId: string,
  entries: AccessEntry[],
) => {
  const sharing = createTestServices(stores).sharingFor(owner);
  const current = await sharing.get(dioramaId);
  if (current.outcome !== "read") throw new Error(`Not allowed to share: ${current.outcome}`);
  const saved = await sharing.save(dioramaId, { baseVersion: current.version, entries });
  if (saved.outcome !== "saved") throw new Error(`Sharing failed: ${saved.outcome}`);
};

export const personWith = (role: SharedRole, { id: userId }: { id: string }): AccessEntry => ({
  subject: { kind: "person", userId },
  role,
});

export const everyoneWith = (role: SharedRole): AccessEntry => ({
  subject: { kind: "everyone" },
  role,
});

export const endMembership = async ({ rows }: TestStorage, { userId, orgId }: OrgUser) =>
  rows.delete("memberships", { userId, orgId });

export const sessionGrant = async (
  { sessions }: Pick<Stores, "sessions">,
  principal: OrgMember,
  diorama: { id: string; currentVersion: { id: string } },
): Promise<VersionGrant> => {
  const sessionIdHash = crypto.randomUUID();
  await sessions.createSession(
    sessionIdHash,
    signInNow(principal),
    Temporal.Duration.from({ hours: 1 }),
  );
  return {
    kind: "version",
    ...orgUserOf(principal),
    heldBy: { kind: "session", sessionIdHash },
    frameAncestors: ["https://app.example"],
    dioramaId: diorama.id,
    versionId: diorama.currentVersion.id,
  };
};

export const createTestGrant = async (stores: Pick<Stores, "oauth">, user: OrgMember) => {
  const hash = crypto.randomUUID();
  await saveTestGrant(stores, signInNow(user), hash);
  return (await stores.oauth.getAccessToken(hash))?.grantId ?? "";
};

export const reserveLongAgo = async ({ rows }: TestStorage, dioramaId: string) =>
  rows.update(
    "storedFiles",
    { dioramaId },
    { reservedAt: Temporal.Now.instant().subtract({ hours: 2 }) },
  );

export const expireDraft = async ({ rows }: TestStorage, draftId: string) =>
  rows.update(
    "drafts",
    { id: draftId },
    { expiresAt: Temporal.Now.instant().subtract({ seconds: 1 }) },
  );

const memoryKeyOf = ({ orgId, dioramaId }: DioramaLocation, sha256: string) =>
  `${orgId}/${dioramaId}/${sha256}`;

export const createMemoryFileStore = () => {
  const objects = new Map<string, Uint8Array>();
  const puts: string[] = [];
  const failingDeletes = new Set<string>();
  const store: FileStore = {
    put: async (location, sha256, content) => {
      puts.push(memoryKeyOf(location, sha256));
      objects.set(memoryKeyOf(location, sha256), content);
    },
    putStream: async (location, sha256, body, size) => {
      const content = new Uint8Array(await new Response(body).arrayBuffer());
      if ((await sha256Hex(content)) !== sha256 || content.byteLength !== size) {
        return { outcome: "mismatch" };
      }
      await store.put(location, sha256, content);
      return { outcome: "stored" };
    },
    stream: async (location, sha256) => {
      const content = objects.get(memoryKeyOf(location, sha256));
      return (
        content &&
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            controller.enqueue(content);
            controller.close();
          },
        })
      );
    },
    copy: async (from, to, sha256) => {
      const content = objects.get(memoryKeyOf(from, sha256));
      if (content) objects.set(memoryKeyOf(to, sha256), content);
    },
    delete: async (location, sha256) => {
      if (failingDeletes.has(location.dioramaId)) throw new Error("Storage is down");
      objects.delete(memoryKeyOf(location, sha256));
    },
    deleteDiorama: async (location) => {
      if (failingDeletes.has(location.dioramaId)) throw new Error("Storage is down");
      for (const key of objects.keys())
        if (key.startsWith(memoryKeyOf(location, ""))) objects.delete(key);
    },
  };
  const count = (dioramaId: string) =>
    [...objects.keys()].filter((key) => key.includes(`/${dioramaId}/`)).length;
  const holds = (dioramaId: string) => count(dioramaId) > 0;
  return { store, puts, holds, count, failingDeletes };
};

export const nextMillisecond = async () => sleep(2);

export const publishTestPage = async (
  { dioramas }: Pick<Stores, "dioramas">,
  owner: Principal,
  dataRules: DataRules = [],
) => {
  const created = await dioramas.createDiorama({
    id: crypto.randomUUID(),
    orgId: owner.orgId,
    ownerId: owner.id,
    page: { title: undefined, description: undefined, thumbnailPath: undefined },
    dataRules,
    files: [{ path: "index.html", sha256: "0", size: 0, contentType: "text/html" }],
  });
  if (created.outcome !== "created") throw new Error(`Creating failed: ${created.outcome}`);
  return created.diorama;
};

export const publishTestPageInSpace = async (
  storage: TestStorage,
  author: Principal,
  spaceId: string,
  dataRules?: DataRules,
) => {
  const { id, orgId, currentVersion } = await publishTestPage(storage, author, dataRules);
  await storage.rows.update("dioramas", { id }, { ownerId: null, spaceId });
  return { id, orgId, owner: { type: "space", spaceId } as const, currentVersion };
};
