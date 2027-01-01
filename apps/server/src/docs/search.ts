import type { SortedResult } from "fumadocs-core/search";
import { createFromSource } from "fumadocs-core/search/server";

import { pageContext } from "../http/page-context.ts";
import { guideTitle, supportedApps } from "../shared/supported-apps.ts";

import { appGuidesParentId } from "./app-guides.tsx";
import { type DocsAudience, getDocsPage, listedDocsSourceFor } from "./source.ts";

const appHeadings = supportedApps.map((app) => ({ id: app.id, content: guideTitle(app) }));

const componentTag = /^<[A-Z]\w*\s[^<]*\/>$/;

const searchFor = (audience: DocsAudience) =>
  createFromSource(listedDocsSourceFor(audience), {
    buildIndex: async ({ url, slugs, data }) => {
      const page = getDocsPage(slugs, audience.orgKind);
      if (!page) throw new Error(`No docs page at ${url}`);
      const { headings, contents } = await page.data.structuredData();
      const hasAppGuides = headings.some(({ id }) => id === appGuidesParentId);
      return {
        id: url,
        url,
        title: data.title,
        ...(data.description !== undefined && { description: data.description }),
        structuredData: {
          headings: hasAppGuides ? headings.concat(appHeadings) : headings,
          contents: contents.filter(({ content }) => !componentTag.test(content)),
        },
      };
    },
  });

const searchesFor = (orgKind: DocsAudience["orgKind"]) => ({
  withSelfHosting: searchFor({ orgKind, selfHostingDocsEnabled: true }),
  withoutSelfHosting: searchFor({ orgKind, selfHostingDocsEnabled: false }),
});

const searches = { team: searchesFor("team"), personal: searchesFor("personal") };

export const searchDocs = async (query: string): Promise<SortedResult[]> => {
  const { orgKind, selfHostingDocsEnabled } = pageContext();
  const { withSelfHosting, withoutSelfHosting } = searches[orgKind];
  return (selfHostingDocsEnabled ? withSelfHosting : withoutSelfHosting).search(query);
};
