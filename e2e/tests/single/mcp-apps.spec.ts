import { EXTENSION_ID } from "@modelcontextprotocol/ext-apps/server";

import { alice, expect, test } from "../../src/fixtures.ts";
import { showInHost } from "../../src/host.ts";
import { connectMcp } from "../../src/mcp.ts";

test("clients without MCP Apps get no views or app-only tools", async ({ browser, mcp }) => {
  const withApps = await (await mcp(alice)).listTools();
  const { client } = await connectMcp(browser, alice, { mcpApps: false });
  await using closing = new AsyncDisposableStack();
  closing.defer(async () => client.close());
  const { tools } = await client.listTools();

  const names = tools.map(({ name }) => name);
  expect(names).toContain("create_diorama");
  expect(names).not.toContain("get_diorama_view");
  expect(names.length).toBeLessThan(withApps.tools.length);
  // oxlint-disable-next-line no-underscore-dangle -- MCP's name for the field
  const uiKeys = tools.flatMap((tool) => Object.keys(tool._meta ?? {}));
  expect(uiKeys).not.toContain("ui");
  expect(uiKeys).not.toContain("openai/ui");

  await expect(client.callTool({ name: "get_diorama_view", arguments: {} })).rejects.toThrow(
    /disabled/,
  );
});

test("2025-era clients, which declare capabilities only once, get every tool", async ({
  browser,
  mcp,
}) => {
  const withApps = await (await mcp(alice)).listTools();
  const { client } = await connectMcp(browser, alice, { mcpApps: false, era: "legacy" });
  await using closing = new AsyncDisposableStack();
  closing.defer(async () => client.close());

  expect((await client.listTools()).tools).toEqual(withApps.tools);
});

test("get-client-info shows what the server and the host each say", async ({ page, mcp }) => {
  const { view } = await showInHost(page, await mcp(alice), {
    toolName: "get-client-info",
    args: {},
    capabilities: { openLinks: {} },
  });

  const info = view.getByRole("region", { name: "Client info" });
  const section = (title: string) =>
    info.locator("details", { has: view.locator("summary", { hasText: title }) });
  await expect(info.locator("details[open]")).toHaveCount(0);

  await section("Server: mcpEra").locator("summary").click();
  await expect(section("Server: mcpEra").locator("pre")).toHaveText('"modern"');
  await section("Server: mcpClientCapabilities").locator("summary").click();
  await expect(section("Server: mcpClientCapabilities").locator("pre")).toContainText(EXTENSION_ID);
  await section("Host: capabilities").locator("summary").click();
  await expect(section("Host: capabilities").locator("pre")).toContainText('"openLinks"');
});
