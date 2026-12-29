import { once } from "node:events";
import { createServer, type Server } from "node:http";

import { configureLogging } from "@diorama-server/logging/configure-logging";
import { answerFailureWithoutLogging, logRequests } from "@diorama-server/logging/requests";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { getLogger } from "@logtape/logtape";
import { SpanStatusCode } from "@opentelemetry/api";
import type { ReadableLogRecord } from "@opentelemetry/sdk-logs";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { z } from "zod";

import { inToolSpan, runJobAndLogFailure } from "./spans.ts";
import { startExporting } from "./start-exporting.ts";
import { traceRequests } from "./trace-requests.ts";

const getDb = useTestDatabase();

const secret = "what-only-the-person-may-see";

const collectInto = <Item>(items: Item[]) => ({
  export: (batch: Item[], onResult: (result: { code: number }) => void) => {
    items.push(...batch);
    onResult({ code: 0 });
  },
  shutdown: async () => undefined,
  forceFlush: async () => undefined,
});

const listen = async () => {
  const server = createServer((_request, response) => response.end("ok")).listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
};

const portOf = (server: Server) => z.object({ port: z.number() }).parse(server.address()).port;

it("exports each request with its queries, fetches and errors, without user data", async () => {
  const spans: ReadableSpan[] = [];
  const logs: ReadableLogRecord[] = [];
  const telemetry = startExporting({
    serviceName: "test",
    spanExporter: collectInto(spans),
    logExporter: collectInto(logs),
  });
  configureLogging({
    lowestLevel: "debug",
    sinks: telemetry.logSinks,
  });
  await using upstream = await listen();
  const upstreamUrl = `http://127.0.0.1:${portOf(upstream)}/${secret}?token=${secret}`;
  const streamed = Promise.withResolvers<undefined>();
  const answered = Promise.withResolvers<undefined>();

  const app = new Hono();
  app.onError(answerFailureWithoutLogging);
  app.use(traceRequests());
  app.use(logRequests({ logger: getLogger("diorama"), successLevelOf: () => "info" }));
  app.get("/files/:name", async (c) => {
    await getDb().execute(sql`SELECT ${secret}::text`);
    await (await fetch(upstreamUrl)).text();
    return c.text("");
  });
  app.get("/broken/:name", async (c) => {
    await getDb().execute(sql`SELECT ${secret}::int`);
    return c.text("");
  });
  app.get("/busy", async (c) => {
    await getDb().execute(sql`SELECT pg_sleep(0.01)`);
    return c.text("");
  });
  app.get("/stream", (c) => {
    answered.promise
      .then(async () => {
        await getDb().execute(sql`SELECT 'after the answer'`);
        await inToolSpan("streamed", {}, async () => {
          await getDb().execute(sql`SELECT 'in a tool'`);
          return {};
        });
      })
      .then(() => {
        streamed.resolve(undefined);
      }, streamed.reject);
    return c.text("");
  });

  await app.request(`/files/${secret}?token=${secret}`, {
    headers: { traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-00` },
  });
  await app.request(`/broken/${secret}`);
  const moreThanThePoolHolds = 30;
  await Promise.all(Array.from({ length: moreThanThePoolHolds }, async () => app.request("/busy")));
  await app.request("/stream");
  answered.resolve(undefined);
  await streamed.promise;
  await runJobAndLogFailure("a job", async () => getDb().execute(sql`SELECT 'in a job'`));
  await getDb().execute(sql`SELECT 'outside'`);
  await telemetry[Symbol.asyncDispose]();

  const spanNamed = (name: string) => {
    const span = spans.find((candidate) => candidate.name === name);
    if (!span) throw new Error(`No span ${name} among ${spans.map((s) => s.name).join(", ")}`);
    return span;
  };
  const childrenOf = (parent: ReadableSpan) =>
    spans.filter((span) => span.parentSpanContext?.spanId === parent.spanContext().spanId);
  const queriesOf = (parent: ReadableSpan) =>
    childrenOf(parent).map((span) => span.attributes["db.query.text"]);

  const exported = [
    ...spans.map(({ name, attributes, events, status }) => ({ name, attributes, events, status })),
    ...logs.map(({ body, attributes }) => ({ body, attributes })),
  ];
  expect(JSON.stringify(exported)).not.toContain(secret);

  const files = spanNamed("GET /files/:name");
  expect(files.parentSpanContext).toBeUndefined();
  expect(files.spanContext().traceId).not.toBe("a".repeat(32));
  expect(files.attributes).toMatchObject({
    "http.route": "/files/:name",
    "http.response.status_code": 200,
  });
  expect(queriesOf(files)).toContain("SELECT $1::text");
  expect(childrenOf(files).map(({ attributes }) => attributes["server.address"])).toContain(
    "127.0.0.1",
  );

  const busy = spans.filter(({ name }) => name === "GET /busy");
  expect(busy.map(queriesOf)).toStrictEqual(
    Array.from({ length: moreThanThePoolHolds }, () => ["SELECT pg_sleep(0.01)"]),
  );

  const broken = spanNamed("GET /broken/:name");
  expect(broken.status.code).toBe(SpanStatusCode.ERROR);
  expect(broken.events).toHaveLength(1);
  expect(broken.events[0]?.attributes?.["exception.message"]).toContain("SELECT $1::int");
  const failure = logs.find(({ attributes }) => attributes["exception.message"] !== undefined);
  expect(failure?.spanContext?.spanId).toBe(broken.spanContext().spanId);

  expect(queriesOf(spanNamed("tools/call streamed"))).toStrictEqual(["SELECT 'in a tool'"]);
  expect(queriesOf(spanNamed("a job"))).toStrictEqual(["SELECT 'in a job'"]);
  expect(JSON.stringify(exported)).not.toMatch(/after the answer|outside/);
});
