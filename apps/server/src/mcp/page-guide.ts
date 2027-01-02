import type { PageSources } from "@diorama-server/core/config/page-sources";
// TODO: use `with { type: "text" }` once Vite supports this
// oxlint-disable-next-line import/default -- ?raw imports the file's text, which is its declarations
import runtimeTypes from "@diorama-server/protocol/runtime-api?raw";
import { memorySkillFiles, SkillsExtension } from "@modelcontextprotocol/server/ext/skills";

import type { McpAppsServer } from "./mcp-apps-server.ts";
import { andFrom, pageGuideText } from "./page-guide-text.ts";
import template from "./page-guide.md?raw";
import { modelOnly } from "./tool-results.ts";

const skillName = "diorama-pages";
const runtimeTypesFile = "runtime.d.ts";

const guide = (types: string, sources: PageSources) =>
  `# Diorama pages\n\n${pageGuideText({ template, runtimeTypes: types, sources })}`;

const skillDescription =
  "How to write diorama pages: page metadata, what a page may load, themes, the page runtime and its types, page data, data rules and patterns. Use before creating or publishing a diorama's pages.";

const pageEssentials = (
  sources: PageSources,
) => `How to write pages, in short. Call page_guide (or read the ${skillName} skill) before using the runtime or page data: it has the full guide, the runtime's types, data rules and patterns.
- Start every page with <!doctype html>. Give it a <title> and a one-sentence <meta name="description">: listings show them, on a card if the page names no thumbnail in <meta property="og:image">.
- Pages are shown in light and dark: declare \`color-scheme: light dark\` on :root and use \`light-dark()\` or system colours, never fixed light-only colours. The theme's variables, such as \`var(--color-text-primary)\`, are always defined and match the app and the chat.
- Scripts load ${andFrom("inline or from the diorama's own files", sources.script)}; images ${andFrom("only from its own files, data: or blob: URIs", sources.media)}; and fetch reaches ${andFrom("only its own files and page data", sources.connect)}. page_guide lists the rest.
- Every page has the runtime's global \`diorama\`, without a script tag of its own. \`await diorama.use("data")\` returns a live store of JSON documents shared by everyone who can open the diorama, or null. Every write gives the version it replaces as ifVersion. Without rules in a diorama.json, only the owner may read or write. Seed data with write_data after publishing, not from the page.`;

export const createPageGuide = async (sources: PageSources) => ({
  skill: await SkillsExtension.load(
    memorySkillFiles({
      [`${skillName}/SKILL.md`]: `---\nname: ${skillName}\ndescription: ${JSON.stringify(skillDescription)}\n---\n\n${guide(`The runtime's TypeScript types are in [${runtimeTypesFile}](${runtimeTypesFile}).`, sources)}`,
      [`${skillName}/${runtimeTypesFile}`]: runtimeTypes,
    }),
    { strict: true },
  ),
  // For clients without skills; the skill holds the same guide.
  text: guide(`\`\`\`ts\n${runtimeTypes}\`\`\``, sources),
  essentials: pageEssentials(sources),
});

export type PageGuide = Awaited<ReturnType<typeof createPageGuide>>;

export const registerPageGuide = (server: McpAppsServer, { text }: PageGuide) => {
  server.registerTool(
    "page_guide",
    {
      title: "Page guide",
      description: `How to write diorama pages in full: page metadata, what a page may load, themes, the page runtime and its TypeScript types, page data, data rules with examples, and patterns for live updates and conflicts. Call it before writing a page that uses the runtime or page data. It's the same text as the ${skillName} skill.`,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: modelOnly },
    },
    () => ({ content: [{ type: "text", text }] }),
  );
};
