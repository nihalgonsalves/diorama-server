import { readFile } from "node:fs/promises";

import { pageGuideText } from "../apps/server/src/mcp/page-guide-text.ts";
import { pageSourcesEnvSchema } from "../packages/core/src/config/page-sources.ts";

import { writeDocsPage } from "./write-docs-page.ts";

const runtimeTypes = await readFile(
  new URL("../packages/protocol/src/runtime-api.ts", import.meta.url),
  "utf8",
);

const template = await readFile(
  new URL("../apps/server/src/mcp/page-guide.md", import.meta.url),
  "utf8",
);

const guide = pageGuideText({
  template,
  runtimeTypes: `\`\`\`ts\n${runtimeTypes}\`\`\``,
  sources: pageSourcesEnvSchema.parse({}).PAGE_SOURCES,
});

const code = /```[\s\S]*?```|`[^`]+`/g;
const [tag] = /<[!/a-z][^>]*>/i.exec(guide.replaceAll(code, "")) ?? [];
if (tag) throw new Error(`The docs would leave out ${tag}. Put it in code in page-guide.md.`);

await writeDocsPage("reference/writing-pages.md", {
  title: "Writing pages",
  description: "What a page can load and do, page data and its rules, and diorama.json.",
  generator: "writing-pages.ts",
  body: `Your agent gets this guide from the server, so you don't need it to make a diorama. Read it to write
or check pages yourself. It's written for the agent: “you” means
the agent, which calls tools such as \`write_data\`.

The hosts listed are the defaults. A server's operator can
[change them](./self-hosting/network.mdx#page-isolation).

${guide}`,
});
