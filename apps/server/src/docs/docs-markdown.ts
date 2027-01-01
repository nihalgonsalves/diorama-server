import { asMarkdown } from "fumadocs-core/server";

import {
  guideTitle,
  type InstructionStep,
  type McpServerInfo,
  opensInstalledApp,
  type SupportedApp,
  supportedApps,
} from "../shared/supported-apps.ts";

import { type DocsAudience, findDocsPage, resolveDocsHref } from "./source.ts";

const codeBlock = (code: string) => `\`\`\`\n${code}\n\`\`\``;

const paragraphs = (...parts: (string | undefined)[]) =>
  parts.filter((part) => part !== undefined && part !== "").join("\n\n");

const stepMarkdown = ({ heading, text, copy, open }: InstructionStep) =>
  paragraphs(
    `**${heading}**`,
    text,
    copy === undefined ? undefined : codeBlock(copy),
    open && `[${open.label}](${open.url})`,
  );

const factsMarkdown = ({ name, shows, connect, guide }: SupportedApp, server: McpServerInfo) =>
  [
    shows === "in-chat" ? "Dioramas open in the chat" : "Dioramas open in your browser",
    ...(guide.linkOnlyIn ?? []).map((place) => `${place}: dioramas open in your browser`),
    ...guide.worksIn.map((place) => `Works in: ${place}`),
    ...(guide.notIn ?? []).map((place) => `Doesn’t work in: ${place}`),
    ...(guide.before ?? []).map((step) => `Before you start: ${step}`),
    ...(connect.type === "link" && opensInstalledApp(connect.urlFor(server))
      ? [`Before you start: The link needs ${name} installed`]
      : []),
  ]
    .map((fact) => `- ${fact}`)
    .join("\n");

const warningMarkdown = ({ title, points, link }: NonNullable<SupportedApp["guide"]["warning"]>) =>
  paragraphs(
    `**${title}**`,
    points.map((point) => `- ${point}`).join("\n"),
    `[${link.label}](${link.url})`,
  );

const appGuideMarkdown = (app: SupportedApp, server: McpServerInfo) => {
  const { name, connect, guide } = app;
  return paragraphs(
    `### ${guideTitle(app)} [#${app.id}]`,
    factsMarkdown(app, server),
    guide.warning && warningMarkdown(guide.warning),
    ...(connect.type === "link"
      ? [`Open this link to add the server to ${name}: <${connect.urlFor(server)}>`]
      : connect.stepsFor(server).map(stepMarkdown)),
    guide.alternative && stepMarkdown(guide.alternative(server)),
    `[${name}’s documentation](${guide.docsUrl})`,
  );
};

/** Fumadocs writes a component as JSX unless it calls `asMarkdown`. */
const markdownComponent = (markdown: string) => () => {
  asMarkdown();
  return markdown;
};

const markdownComponents = (server: McpServerInfo) => ({
  Example: markdownComponent(""),
  Screenshot: markdownComponent(""),
  ServerAddress: markdownComponent(codeBlock(server.mcpUrl)),
  AppGuides: markdownComponent(
    paragraphs(...supportedApps.map((app) => appGuideMarkdown(app, server))),
  ),
});

const relativeLinkTarget = /(?<=\]\()\.{1,2}\/[^)\s]+(?=\))/g;

export const docsMarkdown = async (
  slugs: string[],
  { server, ...audience }: DocsAudience & { server: McpServerInfo },
): Promise<
  | { type: "found"; path: string; markdown: string }
  | { type: "on-project-site"; path: string }
  | { type: "not-found" }
> => {
  const found = findDocsPage(slugs, audience, markdownComponents(server));
  if (found.type !== "found") return found;
  const { page } = found;
  const content = await page.data.getText("processed");
  return {
    type: "found",
    path: page.url,
    markdown: paragraphs(
      `# ${page.data.title}`,
      page.data.description,
      content.replaceAll(relativeLinkTarget, (href) => resolveDocsHref(href, page, audience)),
    ),
  };
};
