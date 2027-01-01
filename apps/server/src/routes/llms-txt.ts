import { Hono } from "hono";

import type { Config } from "../config.ts";
import type { Mode, SignUp } from "../modes/mode.ts";
import { docsPath } from "../shared/docs.ts";
import { llmsTxtPath } from "../shared/llms-txt.ts";
import {
  appLabel,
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

const connectText = (app: SupportedApp, server: McpServerInfo) => {
  const { connect } = app;
  const label = appLabel(app);
  return connect.type === "link"
    ? `- ${label}: the person opens <${connect.urlFor(server)}>`
    : `- ${label}: ${connect.stepsFor(server).map(stepText).join(" Then: ")}`;
};

export const createLlmsTxtRoute = ({
  config,
  mode: { orgKind, signUp },
}: {
  config: Config;
  mode: Pick<Mode, "orgKind" | "signUp">;
}) => {
  const server = { appName: config.appName, mcpUrl: config.mcpUrl.href };
  const bodyWith = (docsLinks: string) => `# ${config.appName}

> ${config.appName} hosts web pages, called dioramas, that agents publish over MCP. People open them in their chat or in a browser, use them, and comment on them.

## Connect

MCP server: ${server.mcpUrl} (Streamable HTTP, with OAuth)

${accountsText(signUp)} The person signs in and allows the app in their own browser. An agent can't do this for them, and must not ask for their password.

${supportedApps.map((app) => connectText(app, server)).join("\n")}
- Any other MCP client: add the server's address as a remote server.

## After connecting

- Call the tool \`page_guide\` before you write a page, then \`create_diorama\` to publish it.
- A new diorama is private to the person. Only they can share it, or approve sharing it.

## Documentation

- [Documentation](${new URL(docsPath, config.publicUrl).href}): guides, reference and explanations. To get Markdown, request any page with \`Accept: text/markdown\`, or add \`.md\` to the address of a page below this one.
${docsLinks}
`;
  return new Hono().get(llmsTxtPath, async (c) => {
    // Lazy, because only Waku's build can compile the docs.
    const { docsMarkdownLinks } = await import("../docs/docs-index.ts");
    const docsLinks = await docsMarkdownLinks(
      { orgKind, selfHostingDocsEnabled: config.selfHostingDocsEnabled },
      config.publicUrl,
    );
    return c.text(bodyWith(docsLinks), 200, { "cache-control": "public, max-age=3600" });
  });
};
