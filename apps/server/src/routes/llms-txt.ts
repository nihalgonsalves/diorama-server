import { onOneLine } from "@diorama-server/core/auth/display-names";
import { Hono } from "hono";

import type { Config } from "../config.ts";
import { prefersMarkdown } from "../http/prefers-markdown.ts";
import type { Mode, SignUp } from "../modes/mode.ts";
import { docsPath } from "../shared/docs.ts";
import { llmsTxtPath } from "../shared/llms-txt.ts";
import { definition } from "../shared/positioning.ts";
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
  [`${heading}.`, text, copy !== undefined && `\`${onOneLine(copy)}\``, open && `<${open.url}>`]
    .filter(Boolean)
    .join(" ");

const connectText = (app: SupportedApp, server: McpServerInfo) => {
  const {
    connect,
    guide: { before = [], notIn = [] },
  } = app;
  const label = appLabel(app);
  const steps =
    connect.type === "link"
      ? `the person opens <${connect.urlFor(server)}>`
      : connect.stepsFor(server).map(stepText).join(" Then: ");
  const limits = [
    before.length > 0 && `Before you start: ${before.join("; ")}.`,
    notIn.length > 0 && `Not in: ${notIn.join("; ")}.`,
  ].filter(Boolean);
  return [`- ${label}: ${steps}`, ...limits].join(" ");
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

> ${definition(config.appName)}

## Connect

MCP server: ${server.mcpUrl} (Streamable HTTP, with OAuth)

${accountsText(signUp)} The person signs in and allows the app in their own browser. An agent can't do this for them, and must not ask for their password.

${supportedApps.map((app) => connectText(app, server)).join("\n")}
- Any other MCP client: add the server's address as a remote server.

## After connecting

- Call the tool \`page_guide\` before you write a page, then \`create_diorama\` to publish it.
- A new diorama is private to the person. Only they can share it, or approve sharing it.
- People can install a diorama on their phone or computer, with “Install as app…” in its menu, in a browser that supports it. It opens in its own window, like any other app.

## Documentation

- [Documentation](${new URL(docsPath, config.publicUrl).href}): guides, reference and explanations. To get Markdown, request any page with \`Accept: text/markdown\`, or add \`.md\` to the address of a page below this one.
${docsLinks}
`;
  const body = async () => {
    // Lazy, because only Waku's build can compile the docs.
    const { docsMarkdownLinks } = await import("../docs/docs-index.ts");
    const docsLinks = await docsMarkdownLinks(
      { orgKind, selfHostingDocsEnabled: config.selfHostingDocsEnabled },
      config.publicUrl,
    );
    return bodyWith(docsLinks);
  };
  return new Hono()
    .get(llmsTxtPath, async (c) =>
      c.text(await body(), 200, { "cache-control": "public, max-age=3600" }),
    )
    .get("/", async (c, next) => {
      c.header("vary", "Accept", { append: true });
      if (!prefersMarkdown(c.req.raw)) return next();
      return c.body(await body(), 200, {
        "content-type": "text/markdown; charset=utf-8",
        "cache-control": "no-store",
        link: `<${config.publicUrl.href}>; rel="canonical"`,
      });
    });
};
