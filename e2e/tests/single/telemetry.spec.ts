import { alice, expect, test } from "../../src/fixtures.ts";
import { publishFiles } from "../../src/mcp.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { collectedTelemetry, storage } from "../../src/stack.ts";

const traceIdOf = (line: string) => /\b[0-9a-f]{32}\b/.exec(line)?.[0];

test.skip(storage === "workers", "The Workers export no telemetry");

test("the built servers export requests, tool calls and queries, without file names", async ({
  page,
  mcp,
}) => {
  const fileName = `private-${crypto.randomUUID()}.txt`;
  const client = await mcp(alice);
  const diorama = await publishFiles(client, { "index.html": "<h1>Hi</h1>", [fileName]: "Hi" });
  await openSignedIn(page, diorama.url, alice);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Hi" })).toBeVisible();
  await client.callTool({ name: "list_comments", arguments: { diorama_id: diorama.id } });

  let lines: string[] = [];
  const linesWith = (...parts: string[]) =>
    lines.filter((line) => parts.every((part) => line.includes(part)));
  const hasQueriesInTraceOf = (...parts: string[]) =>
    linesWith(...parts).some((span) => {
      const traceId = traceIdOf(span);
      return traceId !== undefined && linesWith("query:SELECT", traceId).length > 0;
    });
  await expect
    .poll(
      async () => {
        lines = await collectedTelemetry();
        return {
          tool: hasQueriesInTraceOf("tools/call list_comments", diorama.id),
          page: hasQueriesInTraceOf("GET /*", diorama.id),
        };
      },
      { timeout: 20_000, intervals: [2_000] },
    )
    .toEqual({ tool: true, page: true });
  expect(linesWith(fileName)).toEqual([]);
});
