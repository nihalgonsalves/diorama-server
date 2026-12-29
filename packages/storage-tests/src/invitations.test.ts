import type { EmailOutcome } from "@diorama-server/core/email/email-sender";
import { invitationLimits } from "@diorama-server/core/sharing/invitation-limits";
import {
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
  let nextDelivery: EmailOutcome = "accepted";
  const services = createTestServices(storage(), discardFiles, async ({ token }) => {
    tokens.push(token);
    return nextDelivery;
  });
  const { invitationsFor, sharingFor, dioramasFor } = services;
  if (!invitationsFor) throw new Error("There are no invitations without an email sender");
  const invite = async (role: "viewer" | "commenter" = "viewer", email = "bob@example.com") => {
    const invited = await invitationsFor(owner).invite(diorama.id, { emails: [email], role });
    if (invited.outcome !== "invited") throw new Error(`Not allowed: ${invited.outcome}`);
    return { outcome: invited.deliveries[0]?.outcome, token: tokens.at(-1) ?? "" };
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
  const { owner, diorama, invite, invitationsFor, sharing, answerWith } = await setUp();
  const email = uniqueEmail();
  answerWith("undeliverable");
  await expect(invite("viewer", email)).resolves.toMatchObject({ outcome: "undeliverable" });
  await expect(sharing()).resolves.toMatchObject({ invitations: [] });
  answerWith("try-later");
  await expect(invite("viewer", email)).resolves.toMatchObject({ outcome: "maybe-not-sent" });
  const [pending] = (await sharing()).invitations;
  expect(pending).toMatchObject({ email, sentAt: undefined });
  await invitationsFor(owner).remove(diorama.id, pending?.id ?? "");

  answerWith("accepted");
  const allowed = invitationLimits.emailsToOneAddress.count - 2;
  for (let count = 0; count < allowed; count += 1) {
    await expect(invite("viewer", email)).resolves.toMatchObject({ outcome: "sent" });
  }
  await expect(invite("viewer", email.replace("@", "+news@"))).resolves.toMatchObject({
    outcome: "recipient-limit",
  });

  await storage().rows.update(
    "emailCounts",
    { counts: "sender", subject: JSON.stringify([owner.issuer, owner.subject]) },
    { count: invitationLimits.emailsFromOnePerson.count },
  );
  await expect(invite("viewer", uniqueEmail())).resolves.toMatchObject({ outcome: "sender-limit" });
});
