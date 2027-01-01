import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import defaultMdxComponents, { createRelativeLink } from "fumadocs-ui/mdx";
import { requestNotFound } from "waku/router/server";

import { pageContext } from "../http/page-context.ts";
import { documentTitle } from "../shared/document-title.ts";

import { appGuideHeadings, AppGuides, appGuidesParentId, ServerAddress } from "./app-guides.tsx";
import { docsSource } from "./source.ts";

export const DocsContent = async ({ slugs }: { slugs: string[] }) => {
  const page = docsSource.getPage(slugs);
  if (!page) {
    requestNotFound();
    return null;
  }
  const { body: Content, toc } = await page.data.load();
  return (
    <DocsPage
      toc={toc.flatMap((item) =>
        item.url === `#${appGuidesParentId}` ? [item].concat(appGuideHeadings) : item,
      )}
    >
      <title>{documentTitle(page.data.title, pageContext().appName)}</title>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <Content
          components={{
            ...defaultMdxComponents,
            a: createRelativeLink(docsSource, page),
            AppGuides,
            ServerAddress,
          }}
        />
      </DocsBody>
    </DocsPage>
  );
};
