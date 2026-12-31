import { authorizeOrg } from "@diorama-server/core/auth/authorization";
import { type OrgMember, type OrgRole, orgUserOf } from "@diorama-server/core/auth/principal";
import { orgSlugSchema } from "@diorama-server/core/orgs/org-store";
import {
  accessTo,
  createTestOrg,
  endMembership,
  issueCredentials,
  personOwner,
  signInNow,
  publishTestPage,
  signInTestMember,
} from "@diorama-server/core/testing";
import { expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const hour = Temporal.Duration.from({ hours: 1 });

const startSession = async (member: OrgMember) => {
  const sessions = storage().sessions;
  const idHash = crypto.randomUUID();
  await sessions.createSession(idHash, signInNow(member), hour);
  return async () => sessions.getSession(idHash);
};

it("an identity signing in again, or many times at once, is one person", async () => {
  const orgId = await createTestOrg(storage());
  const signIn = async () =>
    signInTestMember(storage(), orgId, {
      subject: "eager",
      email: "eager@example.com",
      groups: ["a"],
    });

  const members = await Promise.all(Array.from({ length: 8 }, signIn));
  members.push(await signIn());

  expect(new Set(members.map(({ id }) => id)).size).toBe(1);
  const people = await storage().rows.find("users", { email: "eager@example.com" });
  expect(people).toHaveLength(1);
});

it("an account's first sign-ins, many at once, make one person with one personal org", async () => {
  const signIn = async () =>
    storage().members.recordSignIn({
      org: { type: "personal" },
      identity: {
        issuer: "https://idp.example",
        subject: "founder",
        email: "founder@example.com",
        emailVerified: true,
        name: "Founder",
        groups: [],
      },
      orgRole: "admin",
      signedInAt: Temporal.Now.instant(),
    });

  const first = await Promise.all(Array.from({ length: 8 }, signIn));
  const again = await signIn();
  expect(again.account).toBe("existing");
  const { principal } = again;

  expect(first.map((signedIn) => signedIn.principal)).toStrictEqual(first.map(() => principal));
  expect(first.filter(({ account }) => account === "new")).toHaveLength(1);
  expect(orgSlugSchema.parse(principal.orgSlug)).not.toContain("founder");
  const { rows } = storage();
  await expect(rows.find("users", { email: "founder@example.com" })).resolves.toHaveLength(1);
  await expect(rows.find("orgs", { kind: "personal" })).resolves.toMatchObject([
    { id: principal.orgId, name: "Personal" },
  ]);
});

it("identities with the same email address are different people", async () => {
  const orgId = await createTestOrg(storage());
  const identity = { subject: "same", email: "shared@example.com", emailVerified: true };
  const people = [
    await signInTestMember(storage(), orgId, identity),
    await signInTestMember(storage(), orgId, { ...identity, subject: "another" }),
    await signInTestMember(storage(), orgId, { ...identity, issuer: "https://other.example" }),
  ];
  expect(new Set(people.map(({ id }) => id)).size).toBe(3);
});

it("each sign-in replaces the role and groups, also for earlier sessions", async () => {
  const orgId = await createTestOrg(storage());
  const signIn = async (orgRole: OrgRole, groups: string[]) =>
    signInTestMember(storage(), orgId, { subject: "promoted", orgRole, groups });

  const getSession = await startSession(await signIn("admin", ["staff", "admins", "staff"]));
  const rights = async () => {
    const session = await getSession();
    if (!session) throw new Error("The session ended");
    return { access: authorizeOrg(session, orgId), groups: session.principal.groups };
  };
  await expect(rights()).resolves.toStrictEqual({
    access: "allowed",
    groups: ["admins", "staff"],
  });

  await signIn("member", ["staff"]);
  await expect(rights()).resolves.toStrictEqual({ access: "refused", groups: ["staff"] });

  await signIn("admin", []);
  await expect(rights()).resolves.toStrictEqual({ access: "allowed", groups: [] });
});

it("a person's role, groups and access in one org don't depend on another", async () => {
  const [acme, other] = await Promise.all([createTestOrg(storage()), createTestOrg(storage())]);
  const inAcme = await signInTestMember(storage(), acme, {
    subject: "both",
    orgRole: "admin",
    groups: ["admins"],
  });
  const inOther = await signInTestMember(storage(), other, { subject: "both", groups: ["guests"] });
  expect(inOther.id).toBe(inAcme.id);

  const acmeSession = await startSession(inAcme);
  const otherSession = await startSession(inOther);
  await expect(acmeSession()).resolves.toMatchObject({ orgRole: "admin", principal: inAcme });
  await expect(otherSession()).resolves.toMatchObject({ orgRole: "member", principal: inOther });

  await endMembership(storage(), orgUserOf(inAcme));
  await expect(acmeSession()).resolves.toBeUndefined();
  await expect(otherSession()).resolves.toMatchObject({ principal: inOther });
});

it("deleting a membership ends all access but keeps the person's dioramas and comments", async () => {
  const oauth = storage().oauth;
  const drafts = storage().drafts;
  const dioramas = storage().dioramas;
  const comments = storage().comments;
  const content = storage().content;
  const orgId = await createTestOrg(storage());
  const signIn = async () => signInTestMember(storage(), orgId, { subject: "leaver" });

  const leaver = await signIn();
  const user = orgUserOf(leaver);
  const diorama = await publishTestPage(storage(), leaver);
  const versionId = diorama.currentVersion.id;
  await comments.create(
    accessTo(leaver, "comment", diorama),
    {
      versionId,
      threadId: undefined,
      agent: undefined,
      viaApp: undefined,
      body: "Check this",
      anchor: undefined,
    },
    { count: 1, since: Temporal.Now.instant().subtract(hour) },
  );

  const hash = crypto.randomUUID();
  const credentials = await issueCredentials(storage(), hash, signInNow(leaver));
  expect(credentials.map(({ status }) => status)).not.toContain("rejected");
  const sessions = storage().sessions;
  await expect(sessions.getSession(hash)).resolves.toBeDefined();
  const oauthGrantId = (await oauth.getAccessToken(hash))?.grantId;
  if (oauthGrantId === undefined) throw new Error("The grant wasn't saved");
  await drafts.createDraft(
    {
      ...user,
      id: crypto.randomUUID(),
      oauthGrantId,
      dioramaId: diorama.id,
      baseVersionId: versionId,
      empty: false,
    },
    hour,
    { hash, ttl: hour },
  );
  const access = accessTo(leaver, "read", diorama);
  await content.saveDownloadToken(access, hash, { versionId, oauthGrantId }, hour);
  await content.saveBootstrap(
    { kind: "version", access, versionId },
    hash,
    {
      binding: { kind: "agent" },
      grant: { heldBy: { kind: "oauth", oauthGrantId }, frameAncestors: undefined },
    },
    hour,
  );

  await endMembership(storage(), user);

  await expect(sessions.getSession(hash)).resolves.toBeUndefined();
  await expect(oauth.getAccessToken(hash)).resolves.toBeUndefined();
  await expect(oauth.takePendingConsent(hash)).resolves.toBeUndefined();
  await expect(oauth.takeAuthorizationCode(hash)).resolves.toBeUndefined();
  await expect(drafts.resolveToken(hash)).resolves.toBeUndefined();
  await expect(content.takeBootstrap(hash)).resolves.toBeUndefined();
  await expect(
    content.resolveDownloadTokenVersion(hash, { dioramaId: diorama.id, versionId }),
  ).resolves.toBeUndefined();

  const returned = await signIn();
  expect(returned.id).toBe(leaver.id);
  await expect(sessions.getSession(hash)).resolves.toBeUndefined();
  await expect(dioramas.getDiorama(diorama.id, returned)).resolves.toMatchObject({
    owner: personOwner(leaver),
  });
  await expect(
    comments.listForDiorama(accessTo(returned, "read_comments", diorama), {
      unresolvedOnly: false,
    }),
  ).resolves.toHaveLength(1);
});
