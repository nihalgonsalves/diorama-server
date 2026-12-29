import { inSpan } from "@diorama-server/telemetry/spans";
import { startExporting } from "@diorama-server/telemetry/start-exporting";
import { SpanStatusCode } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { commitIf } from "./database.ts";
import { literal } from "./expressions.ts";
import { orgs } from "./schema.ts";
import { openSqliteFile } from "./sqlite-file.ts";
import { createMigratedFile } from "./test-storage.ts";

const secret = "what-only-the-person-may-see";

it("exports queries, pooled queries and batches in their trace, without user data", async () => {
  await using closing = new AsyncDisposableStack();
  const { db, queries, close } = openSqliteFile(await createMigratedFile(closing));
  closing.defer(close);
  const spans: ReadableSpan[] = [];
  const telemetry = startExporting({
    serviceName: "test",
    spanExporter: {
      export: (batch: ReadableSpan[], onResult: (result: { code: number }) => void) => {
        spans.push(...batch);
        onResult({ code: 0 });
      },
      shutdown: async () => undefined,
    },
  });
  const rename = db.update(orgs).set({ name: secret }).where(eq(orgs.slug, secret));

  await inSpan("read", {}, async () => db.run(sql`select ${secret}, ${literal(`it's ${secret}`)}`));
  await inSpan("pooled", {}, async () =>
    Promise.all([queries.db.run(sql`select 1`), queries.db.run(sql`select 2`)]),
  );
  await inSpan("committed", {}, async () => commitIf(db, sql`true`, rename));
  await inSpan("refused", {}, async () => commitIf(db, sql`false`, rename));
  await inSpan("failed", {}, async () => db.run(sql`select missing`).catch(() => undefined));
  await db.run(sql`select 'outside'`);
  await telemetry[Symbol.asyncDispose]();

  const queriesIn = (name: string) => {
    const parent = spans.find((span) => span.name === name)?.spanContext().spanId;
    return spans
      .filter((span) => parent !== undefined && span.parentSpanContext?.spanId === parent)
      .map((span) => ({
        name: span.name,
        text: span.attributes["db.query.text"],
        failed: span.status.code === SpanStatusCode.ERROR,
      }));
  };
  expect(queriesIn("read")).toStrictEqual([
    { name: "sqlite.query:SELECT", text: "select ?, ?", failed: false },
  ]);
  expect(queriesIn("pooled").map(({ text }) => text)).toHaveLength(2);
  for (const outcome of ["committed", "refused"]) {
    const [batch, ...others] = queriesIn(outcome);
    expect(others).toStrictEqual([]);
    expect(batch).toMatchObject({ name: "sqlite.query:BATCH", failed: false });
    expect(batch?.text).toMatch(/^insert into "guards".*; update "orgs"/);
  }
  expect(queriesIn("failed")).toMatchObject([{ failed: true }]);
  expect(spans).toHaveLength(11);
  expect(
    JSON.stringify(spans.map(({ name, attributes, events }) => [name, attributes, events])),
  ).not.toContain(secret);
});
