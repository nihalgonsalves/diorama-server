import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import defaultMdxComponents, { createRelativeLink } from "fumadocs-ui/mdx";
import { requestNotFound } from "waku/router/server";

import { pageContext } from "../http/page-context.ts";
import { documentTitle } from "../shared/document-title.ts";

import { docsSource } from "./source.ts";

export const DocsContent = async ({ slugs }: { slugs: string[] }) => {
  const page = docsSource.getPage(slugs);
  if (!page) {
    requestNotFound();
    return null;
  }
  const { body: Content, toc } = await page.data.load();
  return (
    <DocsPage toc={toc}>
      <title>{documentTitle(page.data.title, pageContext().appName)}</title>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <Content
          components={{ ...defaultMdxComponents, a: createRelativeLink(docsSource, page) }}
        />
      </DocsBody>
    </DocsPage>
  );
};
