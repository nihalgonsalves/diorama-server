import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { DeliveryJob } from "@diorama-server/core/events/delivery-scheduler";
import type { WebhookRequest, WebhookSender } from "@diorama-server/core/events/webhook-sender";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { createServices } from "@diorama-server/core/services";
import {
  createTestGrant,
  createTestOrg,
  discardFiles,
  discardWebhooks,
  endMembership,
  everyoneWith,
  publishTestPage,
  shareDiorama,
  signInTestMember,
} from "@diorama-server/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const secret = `whsec_${new Uint8Array(32).fill(7).toBase64()}`;
const url = "https://hooks.example/comments";
const decoder = new TextDecoder();

const messageJson = jsonCodec(
  z.object({
    type: z.string().optional(),
    challenge: z.string().optional(),
    commentId: z.string().optional(),
  }),
);

type Answer = Awaited<ReturnType<WebhookSender>>;
const accepted: Answer = { outcome: "answered", status: 200, body: undefined };

/** Keeps jobs until the test runs them, as a queue would: in any order, twice or never. */
const createHeldJobs = () => {
  const held: { job: DeliveryJob; at: Temporal.Instant | undefined }[] = [];
  return {
    scheduler: {
      schedule: async (job: DeliveryJob, at?: Temporal.Instant) => {
        // As a queue would carry it.
        held.push({ job: structuredClone(job), at });
      },
    },
    take: () => held.splice(0),
    drop: () => {
      held.length = 0;
    },
  };
};

const setUp = (answer: (request: WebhookRequest, body: string) => Answer | Promise<Answer>) => {
  const sent: { id: string; subscriptionId: string; body: string }[] = [];
  const jobs = createHeldJobs();
  const services = createServices({
    ...storage(),
    files: discardFiles,
    deliveryScheduler: jobs.scheduler,
    webhooks: {
      sendVerification: async ({ body }) => {
        const { challenge } = messageJson.parse(decoder.decode(body));
        return { ...accepted, body: JSON.stringify({ challenge }) };
      },
      send: async (request) => {
        const body = decoder.decode(request.body);
        const { type } = messageJson.parse(body);
        sent.push({
          id: request.headers["webhook-id"] ?? "",
          subscriptionId: request.headers["x-mcp-subscription-id"] ?? "",
          body: type ?? body,
        });
        return answer(request, body);
      },
      secrets: discardWebhooks.secrets,
      bodies: {
        event: (_principal, { commentId }) => JSON.stringify({ commentId }),
        accessEnded: () => JSON.stringify({ type: "terminated" }),
        verification: (challenge) => JSON.stringify({ type: "verification", challenge }),
      },
    },
  });
  const runAll = async () => {
    for (let round = jobs.take(); round.length > 0; round = jobs.take()) {
      for (const { job } of round) await services.webhookDeliveries.handle(job);
    }
  };
  return { ...services, sent, jobs, runAll };
};

const deliveredIds = (sent: { body: string }[]) =>
  sent.map(({ body }) => messageJson.parse(body).commentId);

const letRetryComeDue = async (id: string) =>
  storage().rows.update(
    "eventSubscriptions",
    { id },
    { nextAttemptAt: Temporal.Now.instant().subtract({ seconds: 1 }) },
  );

describe("webhook deliveries", () => {
  let alice: OrgMember;
  let bob: OrgMember;

  beforeAll(async () => {
    const orgId = await createTestOrg(storage());
    alice = await signInTestMember(storage(), orgId, { subject: "alice" });
    bob = await signInTestMember(storage(), orgId, { subject: "bob" });
  });

  const subscribe = async (
    { commentEventsFor, commentsFor, runAll }: ReturnType<typeof setUp>,
    principal = alice,
    owner = principal,
    dioramaId?: string,
  ) => {
    const id = dioramaId ?? (await publishTestPage(storage(), owner)).id;
    const grantId = await createTestGrant(storage(), principal);
    const events = commentEventsFor({ principal, grantId });
    const result = await events.subscribe(id, {
      url,
      secret,
      cursor: "now",
      maxAge: undefined,
      ttl: undefined,
    });
    if (result.outcome !== "subscribed") throw new Error(`Subscribing failed: ${result.outcome}`);
    await runAll();
    const comment = async (body: string) => {
      const created = await commentsFor({ principal: owner }).create(id, { body });
      if (created.outcome !== "created") throw new Error(`Commenting failed: ${created.outcome}`);
      return created.id;
    };
    return { dioramaId: id, grantId, events, comment, subscription: result };
  };

  it("jobs that run twice at the same time deliver each comment once, in order", async () => {
    const test = setUp(async () => {
      await new Promise((wake) => {
        setTimeout(wake, 20);
      });
      return accepted;
    });
    const { comment } = await subscribe(test);
    const ids = [await comment("one"), await comment("two"), await comment("three")];

    const jobs = test.jobs.take();
    await Promise.all(
      [...jobs, ...jobs].map(async ({ job }) => test.webhookDeliveries.handle(job)),
    );
    const subscriptions = test.jobs.take();
    await Promise.all(
      [...subscriptions, ...subscriptions].map(async ({ job }) =>
        test.webhookDeliveries.handle(job),
      ),
    );

    expect(deliveredIds(test.sent)).toStrictEqual(ids);
  });

  it("one job delivers a comment to some subscriptions, and schedules the others", async () => {
    const test = setUp(() => accepted);
    const { comment, dioramaId, events } = await subscribe(test);
    for (let count = 1; count < 7; count += 1) {
      await events.subscribe(dioramaId, {
        url: `${url}/${count}`,
        secret,
        cursor: "now",
        maxAge: undefined,
        ttl: undefined,
      });
    }

    await test.runAll();

    const id = await comment("for everyone");
    const [first] = test.jobs.take();
    if (!first) throw new Error("The comment scheduled no job");

    await test.webhookDeliveries.handle(first.job);

    expect(test.sent).toHaveLength(5);

    await test.runAll();

    expect(deliveredIds(test.sent)).toStrictEqual(Array.from({ length: 7 }, () => id));
    expect(new Set(test.sent.map(({ subscriptionId }) => subscriptionId)).size).toBe(7);
  });

  it("the sweep delivers what the scheduler lost", async () => {
    const test = setUp(() => accepted);
    const { comment } = await subscribe(test);
    const id = await comment("lost");

    test.jobs.drop();

    await test.webhookDeliveries.sweep();

    await test.runAll();

    expect(deliveredIds(test.sent)).toStrictEqual([id]);
  });

  it("retries keep the message id, then delivery suspends until a refresh, and nothing is lost", async () => {
    let isUp = false;
    const test = setUp(() => (isUp ? accepted : { ...accepted, status: 500 }));
    const { comment, events, dioramaId, subscription } = await subscribe(test);
    const id = await comment("one");
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await test.runAll();

      await letRetryComeDue(subscription.id);

      await test.webhookDeliveries.sweep();
    }
    expect(test.sent).toHaveLength(5);
    expect(new Set(test.sent.map((message) => message.id)).size).toBe(1);

    isUp = true;
    const refreshed = await events.subscribe(dioramaId, {
      url,
      secret,
      cursor: 999,
      maxAge: undefined,
      ttl: undefined,
    });
    expect(refreshed).toMatchObject({
      outcome: "subscribed",
      id: subscription.id,
      cursor: 0,
      truncated: false,
      previous: { active: false, lastError: "http_5xx" },
    });

    await test.runAll();

    expect(deliveredIds(test.sent.slice(5))).toStrictEqual([id]);
  });

  it("410 skips one comment and goes on with the next", async () => {
    let status = 410;
    const test = setUp(() => ({ ...accepted, status }));
    const { comment } = await subscribe(test);
    await comment("refused");

    await test.runAll();

    status = 200;
    const next = await comment("accepted");

    await test.runAll();

    expect(test.sent).toHaveLength(2);
    expect(deliveredIds(test.sent)[1]).toBe(next);
  });

  it("a comment that the endpoint always refuses doesn't block the next one", async () => {
    let refused = "";
    const test = setUp((_request, body) => ({
      ...accepted,
      status: messageJson.parse(body).commentId === refused ? 422 : 200,
    }));
    const { comment, subscription } = await subscribe(test);
    refused = await comment("refused");
    const next = await comment("accepted");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await test.runAll();

      await letRetryComeDue(subscription.id);

      await test.webhookDeliveries.sweep();
    }

    expect(deliveredIds(test.sent)).toStrictEqual([...Array<string>(5).fill(refused), next]);
  });

  it("a full sender doesn't count against the endpoint", async () => {
    let isFull = true;
    const test = setUp(() => (isFull ? { outcome: "at-capacity" } : accepted));
    const { comment, subscription } = await subscribe(test);
    const id = await comment("one");
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await letRetryComeDue(subscription.id);

      await test.webhookDeliveries.sweep();

      await test.runAll();
    }
    isFull = false;
    await letRetryComeDue(subscription.id);

    await test.webhookDeliveries.sweep();

    await test.runAll();

    expect(test.sent).toHaveLength(9);
    expect(deliveredIds(test.sent).at(-1)).toBe(id);
  });

  it("a delivery under an old grant can't end a subscription that a new grant renewed", async () => {
    const { eventSubscriptions: store } = storage();
    const test = setUp(() => accepted);
    const { comment, subscription, dioramaId } = await subscribe(test);
    await comment("one");
    const old = await store.claim(subscription.id, Temporal.Duration.from({ minutes: 1 }));
    if (old.type !== "claimed") throw new Error("Not claimed");
    await subscribe(test, alice, alice, dioramaId);

    await expect(store.end(old.delivery)).resolves.toBe("superseded");
  });

  it("a delivery that outlives its lease can't move the cursor", async () => {
    const { eventSubscriptions: store } = storage();
    const test = setUp(() => accepted);
    const { comment, subscription } = await subscribe(test);
    await comment("one");
    const slow = await store.claim(subscription.id, Temporal.Duration.from({ seconds: 0 }));
    const fast = await store.claim(subscription.id, Temporal.Duration.from({ minutes: 1 }));
    if (slow.type !== "claimed" || fast.type !== "claimed") throw new Error("Not claimed");
    await expect(store.settle(slow.delivery, { type: "delivered", cursor: 1 })).resolves.toBe(
      "lease-lost",
    );
    await expect(store.settle(fast.delivery, { type: "delivered", cursor: 1 })).resolves.toBe(
      "caught-up",
    );
  });

  it("leaves out only what the subscriber's own agent wrote through the same grant", async () => {
    const test = setUp(() => accepted);
    const { dioramaId, grantId } = await subscribe(test);
    const write = async (agent?: { name: string; grantId: string }) => {
      const created = await test
        .commentsFor({ principal: alice, agent })
        .create(dioramaId, { body: "Hi" });
      return created.outcome === "created" ? created.id : undefined;
    };
    await write({ name: "Claude", grantId });
    const expected = [
      await write(),
      await write({ name: "ChatGPT", grantId: crypto.randomUUID() }),
    ];
    await write({ name: "Claude", grantId });

    await test.runAll();

    expect(deliveredIds(test.sent)).toStrictEqual(expected);
  });

  it("a guest gets the comments until the owner removes them", async () => {
    const test = setUp(() => accepted);
    const diorama = await publishTestPage(storage(), alice);
    const guest = await signInTestMember(storage(), await createTestOrg(storage(), "personal"), {
      subject: "guest",
    });
    await storage().rows.insert("guestAccess", {
      dioramaId: diorama.id,
      userId: guest.id,
      role: "viewer",
    });
    const { comment } = await subscribe(test, guest, alice, diorama.id);
    await comment("the guest may read this");

    await test.runAll();

    await test.sharingFor(alice).removeGuest(diorama.id, guest.id);

    await comment("the guest may not");

    await test.runAll();

    expect(test.sent).toHaveLength(2);
    expect(test.sent[1]).toMatchObject({ body: "terminated" });
  });

  it("losing the diorama ends the subscription, and sends no comment", async () => {
    const test = setUp(() => accepted);
    const diorama = await publishTestPage(storage(), alice);
    await shareDiorama(storage(), alice, diorama.id, [everyoneWith("viewer")]);
    const { comment, subscription } = await subscribe(test, bob, alice, diorama.id);
    await comment("bob may read this");

    await test.runAll();

    await shareDiorama(storage(), alice, diorama.id, []);
    await comment("bob may not");

    await test.runAll();

    expect(test.sent).toHaveLength(2);
    expect(test.sent[1]).toMatchObject({ body: "terminated" });
    await expect(
      storage().rows.find("eventSubscriptions", { id: subscription.id }),
    ).resolves.toStrictEqual([]);
  });

  it("nothing is sent once the MCP grant has ended, by expiry, revocation or membership", async () => {
    const orgId = await createTestOrg(storage());
    const test = setUp(() => accepted);
    const expired = await subscribe(test, alice);
    await storage().rows.update(
      "grants",
      { id: expired.grantId },
      { expiresAt: Temporal.Now.instant().subtract({ seconds: 1 }) },
    );
    await expired.comment("after expiry");
    const revoked = await subscribe(test, alice);
    await storage().rows.delete("grants", { id: revoked.grantId });
    await revoked.comment("after revocation");

    const carol = await signInTestMember(storage(), orgId, { subject: "carol" });
    const left = await subscribe(test, carol);
    await endMembership(storage(), { userId: carol.id, orgId });

    await test.webhookDeliveries.sweep();

    await test.runAll();

    // The sweep also finds other tests' subscriptions.
    const ours = new Set([expired, revoked, left].map(({ subscription }) => subscription.id));
    expect(
      test.sent.filter(
        ({ subscriptionId, body }) => ours.has(subscriptionId) && body !== "terminated",
      ),
    ).toHaveLength(0);
    await expect(
      storage().rows.find("eventSubscriptions", { id: left.subscription.id }),
    ).resolves.toStrictEqual([]);
  });
});
