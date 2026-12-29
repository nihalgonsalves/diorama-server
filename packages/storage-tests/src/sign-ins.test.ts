import { type ProviderAccount, signInOf } from "@diorama-server/core/auth/principal";
import {
  accessTo,
  createTestOrg,
  credentialIssuers,
  issueCredentials,
  nextMillisecond,
  saveTestGrant,
  signInNow,
  publishTestPage,
  signInTestMember,
} from "@diorama-server/core/testing";
import { expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

it.each([
  {
    event: "its account is deleted",
    end: async (account: ProviderAccount) =>
      storage().rows.delete("accounts", { issuer: account.issuer, subject: account.subject }),
  },
  {
    event: "its account's access ends",
    end: async (account: ProviderAccount) => storage().members.endAccessFromEarlierSignIns(account),
  },
])("what a sign-in opens ends when $event, and no other account's does", async ({ end }) => {
  const sessions = storage().sessions;
  const oauth = storage().oauth;
  const first = await signInTestMember(storage(), await createTestOrg(storage()), {
    subject: crypto.randomUUID(),
  });
  const second = { ...first, subject: crypto.randomUUID() };
  await storage().rows.insert("accounts", {
    userId: second.id,
    issuer: second.issuer,
    subject: second.subject,
  });

  const signIn = async (member: typeof first) => {
    const hash = crypto.randomUUID();
    const issued = await issueCredentials(storage(), hash, signInNow(member));
    expect(issued.map(({ status }) => status)).not.toContain("rejected");
    return hash;
  };
  const [ofFirst, ofSecond] = [await signIn(first), await signIn(second)];
  await expect(sessions.getSession(ofFirst)).resolves.toMatchObject({ principal: first });
  await expect(oauth.getAccessToken(ofFirst)).resolves.toMatchObject({ principal: first });

  await end(first);

  await expect(sessions.getSession(ofFirst)).resolves.toBeUndefined();
  await expect(oauth.getAccessToken(ofFirst)).resolves.toBeUndefined();
  await expect(oauth.takePendingConsent(ofFirst)).resolves.toBeUndefined();
  await expect(oauth.takeAuthorizationCode(ofFirst)).resolves.toBeUndefined();

  await expect(sessions.getSession(ofSecond)).resolves.toMatchObject({ principal: second });
  await expect(oauth.getAccessToken(ofSecond)).resolves.toMatchObject({ principal: second });
  await expect(oauth.takePendingConsent(ofSecond)).resolves.toMatchObject({
    subject: second.subject,
  });
  await expect(oauth.takeAuthorizationCode(ofSecond)).resolves.toMatchObject({
    subject: second.subject,
  });
});

it("a sign-in opens nothing once its account's access has ended, but a later one does", async () => {
  const members = storage().members;
  const orgId = await createTestOrg(storage());
  const identity = {
    issuer: "https://idp.example",
    subject: "returning",
    emailVerified: false,
    groups: [],
  };
  const signIn = async (signedInAt: Temporal.Instant) =>
    storage().members.recordSignIn({
      org: { type: "existing", orgId },
      identity,
      orgRole: "member",
      signedInAt,
    });
  const open = async (member: Awaited<ReturnType<typeof signIn>>) =>
    (await issueCredentials(storage(), crypto.randomUUID(), signInOf(member))).map((issued) => {
      if (issued.status === "rejected") throw issued.reason;
      return typeof issued.value === "string" ? issued.value : issued.value.type;
    });

  const nothing = Array.from({ length: 4 }, () => "access-ended-since-sign-in");

  const earlier = await signIn(await members.storeTimeNow());
  const receivedBeforeTheEnd = await members.storeTimeNow();
  await members.endAccessFromEarlierSignIns(identity);
  await expect(open(earlier)).resolves.toStrictEqual(nothing);
  await expect(open(await signIn(receivedBeforeTheEnd))).resolves.toStrictEqual(nothing);

  await nextMillisecond();
  const later = await signIn(await members.storeTimeNow());
  expect(later.principal).toStrictEqual(earlier.principal);
  await expect(open(later)).resolves.toStrictEqual(["created", "saved", "saved", "created"]);
});

it("a sign-in opens nothing that outlives its account's access, whichever comes first", async () => {
  const { members, sessions, oauth } = storage();
  const member = await signInTestMember(storage(), await createTestOrg(storage()), {
    subject: "racing",
  });
  const signIn = signInNow(member);
  const session = crypto.randomUUID();
  await issueCredentials(storage(), session, signIn);
  const hashes = Array.from({ length: 10 }, () => crypto.randomUUID());
  const openAll = async (some: string[]) =>
    Promise.all(
      some
        .flatMap((hash) => credentialIssuers(storage(), hash, signIn, session))
        .map(async (open) => open()),
    );
  await Promise.all([
    openAll(hashes.slice(0, 5)),
    members.endAccessFromEarlierSignIns(member),
    openAll(hashes.slice(5)),
  ]);

  for (const hash of hashes) {
    await expect(sessions.getSession(hash)).resolves.toBeUndefined();
    await expect(oauth.getAccessToken(hash)).resolves.toBeUndefined();
    await expect(oauth.takePendingConsent(hash)).resolves.toBeUndefined();
    await expect(oauth.takeAuthorizationCode(hash)).resolves.toBeUndefined();
  }
});

it("drafts, downloads and browser links end no later than their grant", async () => {
  const oauth = storage().oauth;
  const content = storage().content;
  const member = await signInTestMember(storage(), await createTestOrg(storage()), {
    subject: "late",
  });
  const diorama = await publishTestPage(storage(), member);
  const versionId = diorama.currentVersion.id;
  const hour = Temporal.Duration.from({ hours: 1 });
  const lifetime = Temporal.Duration.from({ minutes: 5 });
  const signIn = signInNow(member);
  const hash = crypto.randomUUID();
  await saveTestGrant(storage(), signIn, hash, lifetime);
  const grant = await oauth.getAccessToken(hash);
  const oauthGrantId = grant?.grantId ?? "";
  const limit = grant?.expiresAt;
  const access = accessTo(member, "read", diorama);

  const { draft, tokenExpiresAt } = await storage().drafts.createDraft(
    {
      userId: member.id,
      orgId: member.orgId,
      id: crypto.randomUUID(),
      oauthGrantId,
      dioramaId: diorama.id,
      baseVersionId: versionId,
      empty: false,
    },
    hour,
    { hash, ttl: hour },
  );
  const expiries = [
    draft.expiresAt,
    tokenExpiresAt,
    await content.saveDownloadToken(access, hash, { versionId, oauthGrantId }, hour),
    await content.saveBootstrap(
      { kind: "version", access, versionId },
      hash,
      {
        binding: { kind: "agent" },
        grant: { heldBy: { kind: "oauth", oauthGrantId }, frameAncestors: undefined },
      },
      hour,
    ),
  ];
  expect(expiries.map((expiry) => expiry?.epochMilliseconds)).toStrictEqual(
    expiries.map(() => limit?.epochMilliseconds),
  );
});

it.each([
  { startsAgainAt: "each-use" as const, hoursLeft: 3 },
  { startsAgainAt: "provider-confirmation" as const, hoursLeft: 1 },
])(
  "2 hours after the provider confirmed, a refresh leaves $hoursLeft of 3 hours if they start again at $startsAgainAt",
  async ({ startsAgainAt, hoursLeft }) => {
    const { oauth, rows } = storage();
    const member = await signInTestMember(storage(), await createTestOrg(storage()), {
      subject: crypto.randomUUID(),
    });
    const first = crypto.randomUUID();
    await saveTestGrant(storage(), signInNow(member), first);
    await rows.update(
      "accounts",
      { subject: member.subject },
      { providerConfirmedAt: Temporal.Now.instant().subtract({ hours: 2 }) },
    );

    const lifetime = Temporal.Duration.from({ hours: 3 });
    const next = crypto.randomUUID();
    const refreshed = await oauth.rotateRefreshToken(
      { clientId: "client", connectionHash: first, refreshTokenHash: first },
      { accessTokenHash: next, accessTokenTtl: lifetime, refreshTokenHash: next },
      Temporal.Duration.from({ minutes: 1 }),
      { lifetime, startsAgainAt },
    );

    if (refreshed.type !== "issued") throw new Error("The refresh was refused");
    const left = Temporal.Now.instant().until(refreshed.accessTokenExpiresAt).total("hours");
    expect(left).toBeCloseTo(hoursLeft, 1);
  },
);

it("extending a session moves its end", async () => {
  const { sessions } = storage();
  const member = await signInTestMember(storage(), await createTestOrg(storage()), {
    subject: crypto.randomUUID(),
  });
  const idHash = crypto.randomUUID();
  await sessions.createSession(idHash, signInNow(member), Temporal.Duration.from({ hours: 1 }));

  await sessions.extendSession(idHash, Temporal.Duration.from({ hours: 3 }));

  const session = await sessions.getSession(idHash);
  const inTwoHours = Temporal.Now.instant().add({ hours: 2 });
  expect(session && Temporal.Instant.compare(session.expiresAt, inTwoHours)).toBe(1);
});

it("a refresh token replaced several times ago revokes only its own grant", async () => {
  const { oauth } = storage();
  const member = await signInTestMember(storage(), await createTestOrg(storage()), {
    subject: crypto.randomUUID(),
  });
  const hour = Temporal.Duration.from({ hours: 1 });
  const refresh = async (connection: string, from: string, to: string) =>
    oauth.rotateRefreshToken(
      { clientId: "client", connectionHash: connection, refreshTokenHash: from },
      { accessTokenHash: to, accessTokenTtl: hour, refreshTokenHash: to },
      hour,
      { lifetime: hour, startsAgainAt: "each-use" },
    );
  const connect = async () => {
    const connection = crypto.randomUUID();
    await saveTestGrant(storage(), signInNow(member), connection);
    const second = crypto.randomUUID();
    const third = crypto.randomUUID();
    const fourth = crypto.randomUUID();
    await refresh(connection, connection, second);
    await refresh(connection, second, third);
    await refresh(connection, third, fourth);
    return { connection, latest: fourth };
  };
  const [stolen, other] = [await connect(), await connect()];

  await expect(
    refresh(stolen.connection, stolen.connection, crypto.randomUUID()),
  ).resolves.toStrictEqual({ type: "refused" });

  await expect(oauth.getAccessToken(stolen.latest)).resolves.toBeUndefined();
  await expect(oauth.getAccessToken(other.latest)).resolves.toBeDefined();
});

it("refreshes at once, or again within the replay window, with one refresh token keep the grant", async () => {
  const { oauth } = storage();
  const member = await signInTestMember(storage(), await createTestOrg(storage()), {
    subject: crypto.randomUUID(),
  });
  const hour = Temporal.Duration.from({ hours: 1 });
  const first = crypto.randomUUID();
  await saveTestGrant(storage(), signInNow(member), first);
  const next = crypto.randomUUID();
  const refresh = async () =>
    oauth.rotateRefreshToken(
      { clientId: "client", connectionHash: first, refreshTokenHash: first },
      { accessTokenHash: next, accessTokenTtl: hour, refreshTokenHash: next },
      hour,
      { lifetime: hour, startsAgainAt: "each-use" },
    );

  const outcomes = [...(await Promise.all([refresh(), refresh(), refresh()])), await refresh()];

  expect(outcomes.map(({ type }) => type)).toStrictEqual(outcomes.map(() => "issued"));
  await expect(oauth.getAccessToken(next)).resolves.toBeDefined();
});
