import type { Org } from "@diorama-server/core/orgs/org-store";
import type { SortedResult } from "fumadocs-core/search";
import { createFromSource } from "fumadocs-core/search/server";

import { pageContext } from "../http/page-context.ts";
import { guideTitle, supportedApps } from "../shared/supported-apps.ts";

import { appGuidesParentId } from "./app-guides.tsx";
import { getDocsPage, source } from "./source.ts";

const appHeadings = supportedApps.map((app) => ({ id: app.id, content: guideTitle(app) }));

const searchFor = (orgKind: Org["kind"]) =>
  createFromSource(source, {
    buildIndex: async ({ url, slugs, data }) => {
      const page = getDocsPage(slugs, orgKind);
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
          contents,
        },
      };
    },
  });

const searches = { team: searchFor("team"), personal: searchFor("personal") };

export const searchDocs = async (query: string): Promise<SortedResult[]> =>
  searches[pageContext().orgKind].search(query);
