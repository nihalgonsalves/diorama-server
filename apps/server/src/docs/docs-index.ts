import { llms } from "fumadocs-core/source/llms";

import { docsMarkdownPath } from "../shared/docs.ts";

import { type DocsAudience, listedDocsSourceFor } from "./source.ts";

export const docsPagePaths = (audience: DocsAudience) =>
  listedDocsSourceFor(audience)
    .getPages()
    .map(({ url }) => url);

export const docsMarkdownLinks = async (audience: DocsAudience, publicUrl: URL) => {
  const listedSource = listedDocsSourceFor(audience);
  const { indexNode } = llms(listedSource, {
    renderUrl: ({ url }) => new URL(docsMarkdownPath(url), publicUrl).href,
  });
  const items = await Promise.all(
    listedSource.getPageTree().children.map(async (node) => indexNode(node)),
  );
  return items.join("\n");
};
