import { readFile } from "node:fs/promises";

import { scriptJson } from "@diorama-server/protocol/shell";
import { isPublishedResult } from "@diorama-server/server/shared/diorama-tools";
import type { CallToolRequest, CallToolResult, Client } from "@modelcontextprotocol/client";
import {
  getToolUiResourceUri,
  type McpUiHostContext,
  type McpUiHostCapabilities,
  McpUiResourceMetaSchema,
  type McpUiStyles,
  type McpUiTheme,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import type { Page } from "@playwright/test";
import { z } from "zod";

import type { HostConfig, HostContextChanges, HostEvent } from "../host/main.ts";

import { hostBundle } from "./stack.ts";

let hostScript: Promise<string> | undefined;
/** Global setup builds it, so it's read on first use rather than on import. */
const loadHostScript = async () => {
  hostScript ??= readFile(hostBundle, "utf8").then((bundle) =>
    bundle.replaceAll("</script", "<\\/script"),
  );
  return hostScript;
};

export const hostStyles = (variables: Partial<McpUiStyles>) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type is stricter than the spec
  variables as McpUiStyles;

const viewResourceSchema = z.object({
  text: z.string(),
  _meta: z.object({ ui: McpUiResourceMetaSchema }),
});

type ResourceCsp = NonNullable<z.infer<typeof McpUiResourceMetaSchema>["csp"]>;

const sourceList = (domains: string[] | undefined, fallback = "") =>
  domains === undefined || domains.length === 0 ? fallback : domains.join(" ");

const viewPolicy = (csp: ResourceCsp = {}) => {
  const resources = sourceList(csp.resourceDomains);
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline' ${resources}`,
    `style-src 'self' 'unsafe-inline' ${resources}`,
    `img-src 'self' data: ${resources}`,
    `font-src 'self' ${resources}`,
    `media-src 'self' data: ${resources}`,
    `connect-src 'self' ${sourceList(csp.connectDomains)}`,
    `frame-src ${sourceList(csp.frameDomains, "'none'")}`,
    "object-src 'none'",
    `base-uri ${sourceList(csp.baseUriDomains, "'self'")}`,
  ].join("; ");
};

export const showInHost = async (
  page: Page,
  client: Client,
  {
    toolName,
    args,
    capabilities = {},
    tools = "proxied",
    refuses = [],
    toolResult,
    hostContext = {},
    rewriteToolCall = (params) => params,
    rewriteToolResult = (answer) => answer,
    keepCard = false,
    desktop = false,
    hostName = "e2e-host",
    viewHost = "e2e-view",
  }: {
    toolName: string;
    args: Record<string, unknown>;
    capabilities?: McpUiHostCapabilities;
    /** `refused`: the host lists `serverTools` but refuses the view's calls. */
    tools?: "proxied" | "unlisted" | "refused";
    refuses?: HostConfig["refuses"];
    toolResult?: CallToolResult;
    hostContext?: McpUiHostContext;
    rewriteToolCall?: (
      params: CallToolRequest["params"],
    ) => CallToolRequest["params"] | Promise<CallToolRequest["params"]>;
    rewriteToolResult?: (answer: CallToolResult) => CallToolResult;
    /** A publish shows a card for its version: unless kept, it's opened as a person would. */
    keepCard?: boolean;
    desktop?: boolean;
    hostName?: string;
    viewHost?: string;
  },
) => {
  const hostUrl = desktop ? "https://127.0.0.1:51685/" : "https://e2e-host.localhost/";
  const viewUrl = desktop ? "http://127.0.0.1:51686/" : `https://${viewHost}.localhost/`;
  const tool = (await client.listTools()).tools.find(({ name }) => name === toolName);
  const resourceUri = tool && getToolUiResourceUri(tool);
  if (resourceUri === undefined) throw new Error(`${toolName} has no view`);
  const [contents] = (await client.readResource({ uri: resourceUri })).contents;
  const resource = viewResourceSchema.parse(contents);
  // oxlint-disable-next-line no-underscore-dangle -- MCP's name for the field
  const { csp, permissions } = resource._meta.ui;
  const policy = viewPolicy(csp);
  const clipboardWrite = permissions?.clipboardWrite !== undefined;
  const granted: McpUiHostCapabilities = {
    sandbox: {
      csp: { frameDomains: csp?.frameDomains ?? [] },
      permissions: clipboardWrite ? { clipboardWrite: {} } : {},
    },
    ...capabilities,
  };

  const result = toolResult ?? (await client.callTool({ name: toolName, arguments: args }));
  const config: HostConfig = {
    hostName,
    viewUrl,
    viewAllow: clipboardWrite ? "clipboard-write" : "",
    capabilities: tools === "unlisted" ? granted : { serverTools: {}, ...granted },
    hostContext,
    toolInput: args,
    toolResult: result,
    proxiesTools: tools === "proxied",
    refuses,
  };

  const events: HostEvent[] = [];
  const toolCalls: string[] = [];
  await page.exposeFunction("hostCallTool", async (params: CallToolRequest["params"]) => {
    toolCalls.push(params.name);
    return rewriteToolResult(await client.callTool(await rewriteToolCall(params)));
  });
  await page.exposeFunction("hostRecord", (event: HostEvent) => {
    events.push(event);
  });

  const script = await loadHostScript();
  await page.route(hostUrl, async (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><body><script>window.hostConfig = ${scriptJson(config)};</script><script type="module">${script}</script></body></html>`,
    }),
  );
  await page.route(viewUrl, async (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "content-security-policy": policy },
      body: resource.text,
    }),
  );
  // Routed pages count as public, so Chromium would refuse their requests to the loopback stack.
  if (page.context().browser()?.browserType().name() === "chromium") {
    await page.context().grantPermissions(["local-network-access"]);
  }
  await page.goto(desktop ? new URL("../host/desktop.html", import.meta.url).href : hostUrl);

  const host = desktop ? page.frameLocator("#host") : page;
  const view = host.frameLocator("#view");
  if (!keepCard && isPublishedResult(result)) {
    await view.getByRole("button", { name: "Show", exact: true }).click();
  }
  return {
    events,
    toolCalls,
    view,
    diorama: view.frameLocator("#page").frameLocator("iframe"),
    teardown: async () => page.evaluate(async () => window.hostTeardown()),
    setTheme: async (theme: McpUiTheme) =>
      page.evaluate((next) => {
        window.hostUpdateContext({ theme: next });
      }, theme),
    updateContext: async (changes: HostContextChanges) =>
      page.evaluate((next) => {
        window.hostUpdateContext(next);
      }, changes),
  };
};
