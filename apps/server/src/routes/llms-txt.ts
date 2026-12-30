import { Hono } from "hono";

import type { Config } from "../config.ts";
import type { SignUp } from "../modes/mode.ts";
import { llmsTxtPath } from "../shared/llms-txt.ts";
import {
  type InstructionStep,
  type McpServerInfo,
  type SupportedApp,
  supportedApps,
} from "../shared/supported-apps.ts";

const accountsText = (signUp: SignUp) => {
  switch (signUp.type) {
    case "open":
      return "There is no separate sign-up. The first time a person connects an app or signs in, that creates their account.";
    case "members-only":
      return `Only members of ${signUp.orgName} can sign in.`;
    default:
      return signUp satisfies never;
  }
};

const stepText = ({ heading, text, copy, open }: InstructionStep) =>
  [`${heading}.`, text, copy !== undefined && `\`${copy}\``, open && `<${open.url}>`]
    .filter(Boolean)
    .join(" ");

const connectText = ({ name, formerName, connect }: SupportedApp, server: McpServerInfo) => {
  const label = formerName === undefined ? name : `${name} (formerly ${formerName})`;
  return connect.type === "link"
    ? `- ${label}: the person opens <${connect.urlFor(server)}>`
    : `- ${label}: ${connect.stepsFor(server).map(stepText).join(" Then: ")}`;
};

export const createLlmsTxtRoute = ({ config, signUp }: { config: Config; signUp: SignUp }) => {
  const server = { appName: config.appName, mcpUrl: config.mcpUrl.href };
  const body = `# ${config.appName}

> ${config.appName} hosts web pages, called dioramas, that agents publish over MCP. People open them in their chat or in a browser, use them, and comment on them.

## Connect

MCP server: ${server.mcpUrl} (Streamable HTTP, with OAuth)

${accountsText(signUp)} The person signs in and allows the app in their own browser. An agent can't do this for them, and must not ask for their password.

${supportedApps.map((app) => connectText(app, server)).join("\n")}
- Any other MCP client: add the server's address as a remote server.

## After connecting

- Call the tool \`page_guide\` before you write a page, then \`create_diorama\` to publish it.
- A new diorama is private to the person. They share it themselves, in their browser. No tool can.
`;
  return new Hono().get(llmsTxtPath, (c) =>
    c.text(body, 200, { "cache-control": "public, max-age=3600" }),
  );
};
