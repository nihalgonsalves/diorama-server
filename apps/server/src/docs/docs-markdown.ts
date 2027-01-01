import { asMarkdown } from "fumadocs-core/server";
import type { ReactNode } from "react";

import { type InstallGuide, installGuides } from "../browser/docs/install-guide-steps.ts";
import { setupPrompt } from "../shared/setup-prompt.ts";
import {
  guideTitle,
  type InstructionStep,
  type McpServerInfo,
  type SupportedApp,
  supportedApps,
} from "../shared/supported-apps.ts";

import { factLabels, factsFor } from "./app-facts.ts";
import { fileTransferHosts } from "./file-transfer-hosts.ts";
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

const factsMarkdown = (app: SupportedApp, server: McpServerInfo) =>
  factsFor(app, { server, connectsWith: "link" })
    .map(({ kind, text }) => {
      const label = factLabels[kind];
      return label === undefined ? `- ${text}` : `- ${label}: ${text}`;
    })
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

const installGuideMarkdown = ({ title, steps }: InstallGuide) =>
  paragraphs(`### ${title}`, ...steps.map(stepMarkdown));

/** Fumadocs writes a component as JSX unless it calls `asMarkdown`. */
const markdownComponent = (markdown: string) => () => {
  asMarkdown();
  return markdown;
};

const AccordionsMarkdown = ({ children }: { children: ReactNode }) => {
  asMarkdown();
  return [children];
};

const AccordionMarkdown = ({ title, children }: { title: string; children: ReactNode }) => {
  asMarkdown();
  return [`### ${title}\n\n`, children];
};

const setupPromptMarkdown =
  (server: McpServerInfo) =>
  ({ firstRequest }: { firstRequest: string }) => {
    asMarkdown();
    return `> ${setupPrompt(server, firstRequest)}`;
  };

type DocsServer = McpServerInfo & Parameters<typeof fileTransferHosts>[0];

const markdownComponents = (server: DocsServer) => ({
  Accordion: AccordionMarkdown,
  Accordions: AccordionsMarkdown,
  Example: markdownComponent(""),
  Screenshot: markdownComponent(""),
  FileTransferHosts: markdownComponent(paragraphs(...fileTransferHosts(server).map(stepMarkdown))),
  ServerAddress: markdownComponent(codeBlock(server.mcpUrl)),
  SetupPrompt: setupPromptMarkdown(server),
  InstallGuides: markdownComponent(paragraphs(...installGuides.map(installGuideMarkdown))),
  AppGuides: markdownComponent(
    paragraphs(...supportedApps.map((app) => appGuideMarkdown(app, server))),
  ),
});

const relativeLinkTarget = /(?<=\]\()\.{1,2}\/[^)\s]+(?=\))/g;

export const docsMarkdown = async (
  slugs: string[],
  { server, ...audience }: DocsAudience & { server: DocsServer },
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
