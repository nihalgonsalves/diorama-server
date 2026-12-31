import type { EmailOutcome } from "@diorama-server/core/email/email-sender";
import { invitationLimits } from "@diorama-server/core/sharing/invitation-limits";
import {
  createTestGrant,
  createTestOrg,
  createTestServices,
  discardFiles,
  publishTestPage,
  signInTestMember,
} from "@diorama-server/core/testing";
import { describe, expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const signInAlone = async (email = `${crypto.randomUUID()}@example.com`) =>
  signInTestMember(storage(), await createTestOrg(storage(), "personal"), {
    subject: crypto.randomUUID(),
    email,
    emailVerified: true,
  });

const setUp = async () => {
  const owner = await signInAlone();
  const diorama = await publishTestPage(storage(), owner);
  const tokens: string[] = [];
  const emailed: string[] = [];
  let nextDelivery: EmailOutcome = "accepted";
  const services = createTestServices(storage(), discardFiles, async ({ to, token }) => {
    tokens.push(token);
    emailed.push(to);
    return nextDelivery;
  });
  const { invitationsFor, sharingFor, dioramasFor, proposalsFor } = services;
  if (!invitationsFor) throw new Error("There are no invitations without an email sender");
  const invite = async (role: "viewer" | "commenter" = "viewer", email = "bob@example.com") => {
    const invited = await invitationsFor(owner).invite(diorama.id, { emails: [email], role });
    if (invited.outcome !== "invited") throw new Error(`Not allowed: ${invited.outcome}`);
    return { unsent: invited.unsent, token: tokens.at(-1) ?? "" };
  };
  const sharing = async () => {
    const read = await sharingFor(owner).get(diorama.id);
    if (read.outcome !== "read") throw new Error(`Not readable: ${read.outcome}`);
    return read;
  };
  return {
    owner,
    diorama,
    invite,
    sharing,
    invitationsFor,
    proposalsFor,
    emailed,
    dioramas: dioramasFor(owner),
    answerWith: (delivery: EmailOutcome) => {
      nextDelivery = delivery;
    },
  };
};

type SetUp = Awaited<ReturnType<typeof setUp>>;

const uniqueEmail = () => `${crypto.randomUUID()}@example.com`;

it("lets in only one of two people who accept at once, and shows whom it was for", async () => {
  const { invite, invitationsFor, sharing } = await setUp();
  const email = uniqueEmail();
  const { token } = await invite("commenter", email);
  const people = await Promise.all([signInAlone(), signInAlone()]);

  const accepted = await Promise.all(
    people.map(async (person) => invitationsFor(person).accept(token)),
  );

  expect(accepted.map(({ outcome }) => outcome).toSorted()).toStrictEqual([
    "accepted",
    "not-usable",
  ]);
  const winner = people[accepted.findIndex(({ outcome }) => outcome === "accepted")];
  await expect(sharing()).resolves.toMatchObject({
    guests: [{ userId: winner?.id, role: "commenter", invitedEmail: email }],
    invitations: [],
  });
});

describe("a link stops working", () => {
  it.each<[string, (context: SetUp, email: string) => Promise<unknown>]>([
    [
      "once it expires",
      async (_, email) =>
        storage().rows.update(
          "invitations",
          { email },
          { expiresAt: Temporal.Now.instant().subtract({ seconds: 1 }) },
        ),
    ],
    ["once it is sent again", async ({ invite }, email) => invite("viewer", email.toUpperCase())],
    [
      "once the owner removes it",
      async ({ owner, diorama, sharing, invitationsFor }) => {
        const [invitation] = (await sharing()).invitations;
        return invitationsFor(owner).remove(diorama.id, invitation?.id ?? "");
      },
    ],
    [
      "once the diorama is deleted, even if it comes back",
      async ({ diorama, dioramas }) => {
        await dioramas.delete(diorama.id);
        await dioramas.restore(diorama.id);
      },
    ],
  ])("%s", async (_, end) => {
    const context = await setUp();
    const email = uniqueEmail();
    const { token } = await context.invite("viewer", email);
    const guest = await signInAlone();
    await expect(context.invitationsFor(guest).open(token)).resolves.toMatchObject({
      role: "viewer",
      isOwn: false,
    });

    await end(context, email);

    await expect(context.invitationsFor(guest).open(token)).resolves.toBeUndefined();
    await expect(context.invitationsFor(guest).accept(token)).resolves.toStrictEqual({
      outcome: "not-usable",
    });
  });
});

it("never lowers a guest's role, and the owner can't use their own invitation", async () => {
  const { owner, invite, invitationsFor, sharing } = await setUp();
  const guest = await signInAlone();
  const [first, second, third] = [uniqueEmail(), uniqueEmail(), uniqueEmail()];
  const acceptAs = async (role: "viewer" | "commenter", email: string) => {
    const { token } = await invite(role, email);
    await expect(invitationsFor(owner).accept(token)).resolves.toStrictEqual({
      outcome: "own-invitation",
    });
    await expect(invitationsFor(guest).accept(token)).resolves.toMatchObject({
      outcome: "accepted",
    });
    return (await sharing()).guests;
  };

  await expect(acceptAs("viewer", first)).resolves.toMatchObject([
    { role: "viewer", invitedEmail: first },
  ]);
  await expect(acceptAs("commenter", second)).resolves.toMatchObject([
    { role: "commenter", invitedEmail: second },
  ]);
  await expect(acceptAs("viewer", third)).resolves.toMatchObject([
    { role: "commenter", invitedEmail: second },
  ]);
});

it("counts emails, even when their invitations are gone or never went out", async () => {
  const { owner, diorama, invite, invitationsFor, sharing, emailed, answerWith } = await setUp();
  const email = uniqueEmail();
  answerWith("undeliverable");
  await expect(invite("viewer", email)).resolves.toMatchObject({ unsent: [email] });
  await expect(sharing()).resolves.toMatchObject({ invitations: [] });
  answerWith("try-later");
  await expect(invite("viewer", email)).resolves.toMatchObject({ unsent: [email] });
  const [pending] = (await sharing()).invitations;
  expect(pending).toMatchObject({ email, sentAt: undefined });
  await invitationsFor(owner).remove(diorama.id, pending?.id ?? "");

  answerWith("accepted");
  const allowed = invitationLimits.emailsToOneAddress.count - 2;
  for (let count = 0; count < allowed; count += 1) {
    await expect(invite("viewer", email)).resolves.toMatchObject({ unsent: [] });
  }
  const alias = email.replace("@", "+news@");
  await expect(invite("viewer", alias)).resolves.toMatchObject({ unsent: [alias] });

  await storage().rows.update(
    "emailCounts",
    { counts: "sender", subject: JSON.stringify([owner.issuer, owner.subject]) },
    { count: invitationLimits.emailsFromOnePerson.count },
  );
  const another = uniqueEmail();
  await expect(invite("viewer", another)).resolves.toMatchObject({ unsent: [another] });
  expect(emailed).toHaveLength(allowed + 2);
});

const propose = async (
  { owner, diorama, proposalsFor }: Pick<SetUp, "owner" | "diorama" | "proposalsFor">,
  emails: string[],
) => {
  const id = await createTestGrant(storage(), owner);
  const proposals = proposalsFor(owner, { id, sharesFromChat: true });
  const proposed = await proposals.propose(
    diorama.id,
    emails.map((email) => ({ to: { kind: "email", email }, role: "viewer" })),
  );
  if (proposed.outcome !== "proposed") throw new Error(proposed.outcome);
  return { proposals, proposalId: proposed.id };
};

describe("an agent's proposal to invite people", () => {
  it("sends each email once, however often it's approved", async () => {
    const context = await setUp();
    const { owner, diorama, emailed, invitationsFor } = context;
    const email = uniqueEmail();
    const { proposals, proposalId } = await propose(context, [email]);
    const inBrowser = async () =>
      invitationsFor(owner).approveProposal(diorama.id, proposalId, {
        emails: [email],
        role: "viewer",
      });

    const answers = await Promise.all([
      inBrowser(),
      inBrowser(),
      proposals.approve(diorama.id, proposalId, "viewer"),
    ]);

    expect(answers.filter(({ outcome }) => outcome === "invited")).toHaveLength(1);
    expect(emailed).toStrictEqual([email]);
    await expect(inBrowser()).resolves.toStrictEqual({ outcome: "proposal-ended" });
    await expect(proposals.statusOf(diorama.id, proposalId)).resolves.toMatchObject({
      status: "approved",
    });
  });

  it("sends nothing once it's denied", async () => {
    const context = await setUp();
    const { diorama, emailed } = context;
    const { proposals, proposalId } = await propose(context, [uniqueEmail()]);
    await proposals.deny(diorama.id, proposalId);
    await expect(proposals.approve(diorama.id, proposalId, "viewer")).resolves.toMatchObject({
      status: "denied",
    });
    expect(emailed).toStrictEqual([]);
  });

  it("emails all but the owner and those with an invitation to the role", async () => {
    const context = await setUp();
    const { owner, diorama, emailed, invite, invitationsFor, sharing, answerWith } = context;
    const [guest, invitedAsViewer, invited, unsent, unknown] = [
      uniqueEmail(),
      uniqueEmail(),
      uniqueEmail(),
      uniqueEmail(),
      uniqueEmail(),
    ];
    const { token } = await invite("viewer", guest);
    await invitationsFor(await signInAlone()).accept(token);
    await invite("viewer", invitedAsViewer);
    await invite("commenter", invited);
    answerWith("try-later");
    await invite("commenter", unsent);
    answerWith("accepted");
    emailed.length = 0;

    const known = [guest, invitedAsViewer, invited, unsent].map((email) => email.toUpperCase());
    await expect(invitationsFor(owner).withoutKnown([...known, unknown])).resolves.toStrictEqual([
      unknown,
    ]);
    const { proposals, proposalId } = await propose(context, [
      ...known,
      unknown,
      owner.email ?? "",
    ]);
    await proposals.approve(diorama.id, proposalId, "commenter");

    expect(emailed.map((email) => email.toLowerCase())).toStrictEqual([
      guest,
      invitedAsViewer,
      unsent,
      unknown,
    ]);
    const { guests, invitations } = await sharing();
    expect(guests).toMatchObject([{ role: "viewer", invitedEmail: guest }]);
    expect(invitations.map(({ role }) => role)).toStrictEqual(
      Array.from({ length: 5 }, () => "commenter"),
    );
  });
});
