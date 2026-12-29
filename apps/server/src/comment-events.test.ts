import { createHmac } from "node:crypto";

import type { WebhookRequest, WebhookSender } from "@diorama-server/core/events/webhook-sender";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { uuidFromTypeId } from "@diorama-server/core/type-ids";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import type { Client } from "@modelcontextprotocol/client";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  connect,
  createTestOAuthClient,
  postMcp,
  signInToMcp,
  startServer,
  structured,
} from "../test/testing.ts";

import { eventOccurrenceSchema } from "./shared/comment-events.ts";
import { commentIdSchema } from "./shared/comments.ts";
import { dioramaWithFilesSchema } from "./shared/diorama-tools.ts";

const getDb = useTestDatabase();

const modernOptions = {
  versionNegotiation: { mode: "auto" as const },
  capabilities: {
    extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } },
  },
};

const eras = [
  { era: "legacy", options: {} },
  { era: "modern", options: modernOptions },
];

const pollSchema = z.object({
  events: z.array(eventOccurrenceSchema),
  cursor: z.string(),
  truncated: z.boolean(),
  hasMore: z.boolean(),
});

const subscribedSchema = z.object({
  id: z.string(),
  refreshBefore: z.iso.datetime(),
  cursor: z.string(),
});

const anything = z.looseObject({});

const verificationJson = jsonCodec(
  z.object({ type: z.literal("verification"), challenge: z.string() }),
);

it("refuses overlong request ids, batches and too many streams, before a stream starts", async () => {
  const appFetch = await startServer(getDb);
  const oauthClient = createTestOAuthClient();
  await signInToMcp(appFetch, oauthClient, "alice@example.com");
  const client = await connect(oauthClient, appFetch);
  const { diorama } = await structured(dioramaWithFilesSchema, client, "create_diorama", {
    content: "<p>Plan</p>",
  });
  await client.close();
  const streamWithId = (id: string) => ({
    jsonrpc: "2.0",
    id,
    method: "events/stream",
    params: { name: "comment.created", arguments: { diorama_id: diorama.id } },
  });
  const post = async (message: unknown) => postMcp(appFetch, message, oauthClient.accessToken());
  const overlong = streamWithId("x".repeat(1000));
  for (const message of [overlong, [streamWithId("one")]]) {
    const refused = await post(message);
    expect(refused.status).toBe(400);
    await expect(refused.json()).resolves.toMatchObject({ id: null, error: { code: -32_600 } });
  }

  const padded = { ...streamWithId("padded"), padding: "a".repeat(64 * 1024) };
  expect((await post(padded)).status).toBe(413);

  const start = async () => {
    const response = await post(streamWithId(crypto.randomUUID()));
    const reader = response.body?.getReader();
    await reader?.read();
    return { response, stop: async () => reader?.cancel() };
  };
  const streams = await Promise.all(Array.from({ length: 50 }, start));
  for (const { response } of streams) {
    expect(response.headers.get("content-type")).toBe("text/event-stream");
  }
  expect((await start()).response.status).toBe(429);
  const listed = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(listed.status).toBe(200);
  await streams[0]?.stop();
  const next = await start();
  expect(next.response.status).toBe(200);
  await Promise.all([...streams, next].map(async ({ stop }) => stop()));
});

it.each([
  { names: { name: "name", title: `Line\n${"x".repeat(1000)}` }, stored: `Line ${"x".repeat(75)}` },
  { names: { name: "name", title: "\u200B" }, stored: "name" },
  { names: { name: "\u200B" }, stored: "integration test" },
])(
  "stores a short, readable name for the agent and the app: $stored",
  async ({ names, stored }) => {
    const appFetch = await startServer(getDb);
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, "alice@example.com");
    const client = await connect(oauthClient, appFetch, modernOptions, names);
    const { diorama } = await structured(dioramaWithFilesSchema, client, "create_diorama", {
      content: "<p>Plan</p>",
    });
    const { comment_id: thread } = await structured(commentIdSchema, client, "view_comments_add", {
      diorama_id: diorama.id,
      body: "Hi",
    });
    const { comment_id: reply } = await structured(commentIdSchema, client, "reply_to_comment", {
      comment_id: thread,
      body: "Hello",
    });
    await client.close();

    const { rows } = await getDb().$client.query(
      "select agent, via_app from comments where id = any($1) order by seq",
      [[uuidFromTypeId(thread), uuidFromTypeId(reply)]],
    );
    expect(rows).toStrictEqual([
      { agent: null, via_app: stored },
      { agent: stored, via_app: null },
    ]);
  },
);

describe.each(eras)("comment events, $era protocol", ({ options }) => {
  const setUp = async (sendWebhook?: WebhookSender) => {
    const appFetch = await startServer(getDb, undefined, undefined, sendWebhook);
    const signIn = async (login: string) => {
      const oauthClient = createTestOAuthClient();
      await signInToMcp(appFetch, oauthClient, login);
      return connect(oauthClient, appFetch, options);
    };
    const [reader, writer] = await Promise.all([
      signIn("alice@example.com"),
      signIn("alice@example.com"),
    ]);
    const { diorama } = await structured(dioramaWithFilesSchema, reader, "create_diorama", {
      content: "<p>Plan</p>",
    });
    const diorama_id = diorama.id;
    const comment = async (client: Client, body: string) => {
      const args = { diorama_id, body };
      return (await structured(commentIdSchema, client, "view_comments_add", args)).comment_id;
    };
    return { signIn, reader, writer, diorama_id, comment };
  };

  it("announces and lists the event", async () => {
    const { reader } = await setUp();
    expect(reader.getServerCapabilities()).toMatchObject({
      extensions: { "io.modelcontextprotocol/events": {} },
    });
    const listed = await reader.request({ method: "events/list" }, anything);
    expect(listed).toMatchObject({
      events: [{ name: "comment.created", delivery: ["push", "poll", "webhook"] }],
    });
  });

  it("polls from a cursor, without what the reader's agent wrote or any comment text", async () => {
    const { reader, writer, diorama_id, comment, signIn } = await setUp();
    const poll = async (params: object, client = reader) =>
      client.request(
        {
          method: "events/poll",
          params: { name: "comment.created", arguments: { diorama_id }, ...params },
        },
        pollSchema,
      );
    const start = await poll({ cursor: null });
    expect(start).toMatchObject({ events: [], hasMore: false });
    const thread = await comment(reader, "Secret words");
    const replyAs = async (client: Client) =>
      structured(commentIdSchema, client, "reply_to_comment", { comment_id: thread, body: "OK" });
    await replyAs(reader);
    const { comment_id: otherAgents } = await replyAs(writer);

    const first = await poll({ cursor: start.cursor, maxEvents: 1 });
    expect(first).toMatchObject({
      events: [{ eventId: thread, data: { diorama_id, comment_id: thread, from: "you" } }],
      hasMore: true,
    });
    expect(JSON.stringify(first)).not.toContain("Secret words");
    const second = await poll({ cursor: first.cursor });
    expect(second.events).toMatchObject([
      { data: { comment_id: otherAgents, thread_id: thread, from: "your_agent" } },
    ]);
    await expect(poll({ cursor: second.cursor })).resolves.toMatchObject({ events: [] });

    await expect(poll({ cursor: "99999" })).resolves.toMatchObject({ truncated: true });
    await expect(poll({ cursor: "nonsense" })).rejects.toMatchObject({ code: -32_602 });
    await expect(poll({ name: "nothing" })).rejects.toMatchObject({ code: -32_023 });
    await expect(poll({ arguments: {} })).rejects.toMatchObject({ code: -32_602 });
    await expect(poll({}, await signIn("bob@example.com"))).rejects.toMatchObject({
      code: -32_024,
    });
  });

  it("streams a comment, and ends when the client cancels", async () => {
    const { reader, writer, diorama_id, comment } = await setUp();
    const received: { method: string; params: unknown }[] = [];
    for (const name of ["active", "event", "heartbeat", "terminated"]) {
      const method = `notifications/events/${name}`;
      reader.setNotificationHandler(method, { params: anything }, (params) => {
        received.push({ method, params });
      });
    }
    const stop = new AbortController();
    const streaming = reader
      .request(
        {
          method: "events/stream",
          params: { name: "comment.created", arguments: { diorama_id } },
        },
        anything,
        { signal: stop.signal },
      )
      .catch(() => "cancelled");
    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
    });
    await comment(writer, "Hello");
    await vi.waitFor(() => {
      expect(received).toHaveLength(2);
    });
    expect(received).toMatchObject([
      { method: "notifications/events/active", params: { truncated: false, heartbeatMs: 30_000 } },
      { method: "notifications/events/event", params: { data: { diorama_id } } },
    ]);
    stop.abort();
    await expect(streaming).resolves.toBe("cancelled");
    // On the legacy protocol only a disconnect ends the stream, as each request has its own server.
    await reader.close();
  });

  it("verifies an endpoint, then delivers signed comments until it unsubscribes", async () => {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const deliveries: { headers: WebhookRequest["headers"]; body: string }[] = [];
    let echoes = false;
    const { reader, writer, diorama_id, comment } = await setUp(async ({ headers, body }) => {
      const text = new TextDecoder().decode(body);
      const signature = createHmac("sha256", key)
        .update(`${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${text}`)
        .digest("base64");
      expect(headers["webhook-signature"]).toBe(`v1,${signature}`);
      const { data } = verificationJson.safeParse(text);
      if (data) {
        return {
          outcome: "answered",
          status: 200,
          body: JSON.stringify({ challenge: echoes ? data.challenge : "guess" }),
        };
      }
      deliveries.push({ headers, body: text });
      return { outcome: "answered", status: 204, body: "" };
    });
    const url = `https://hooks.example/${crypto.randomUUID()}`;
    const subscription = { name: "comment.created", arguments: { diorama_id } };
    const subscribe = async (delivery: object = {}) =>
      reader.request(
        {
          method: "events/subscribe",
          params: {
            ...subscription,
            delivery: { mode: "webhook", url, secret: `whsec_${key.toBase64()}`, ...delivery },
          },
        },
        subscribedSchema,
      );
    await expect(subscribe({ url: "http://hooks.example/" })).rejects.toMatchObject({
      code: -32_602,
    });
    await expect(subscribe({ secret: "whsec_c2hvcnQ=" })).rejects.toMatchObject({ code: -32_602 });
    await expect(subscribe()).rejects.toMatchObject({
      code: -32_027,
      data: { reason: "challenge_failed" },
    });
    echoes = true;
    const { id } = await subscribe();
    await expect(subscribe()).resolves.toMatchObject({ id });

    await comment(writer, "Hello");
    await vi.waitFor(() => {
      expect(deliveries).toHaveLength(1);
    });
    expect(deliveries[0]?.headers["x-mcp-subscription-id"]).toBe(id);
    expect(jsonCodec(eventOccurrenceSchema).parse(deliveries[0]?.body ?? "")).toMatchObject({
      data: { diorama_id },
      cursor: "1",
    });

    const unsubscribe = async () =>
      reader.request(
        { method: "events/unsubscribe", params: { ...subscription, delivery: { url } } },
        anything,
      );
    await unsubscribe();
    await expect(unsubscribe()).rejects.toMatchObject({
      code: -32_023,
      data: { kind: "subscription" },
    });
  });
});
