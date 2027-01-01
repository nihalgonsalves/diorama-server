import type { SortedResult } from "fumadocs-core/search";
import { createFromSource } from "fumadocs-core/search/server";

import { guideTitle, supportedApps } from "../shared/supported-apps.ts";

import { appGuidesParentId } from "./app-guides.tsx";
import { docsSource } from "./source.ts";

const appHeadings = supportedApps.map((app) => ({ id: app.id, content: guideTitle(app) }));

const { search } = createFromSource(docsSource, {
  buildIndex: async ({ url, data }) => {
    const { headings, contents } = await data.structuredData();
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

export const searchDocs = async (query: string): Promise<SortedResult[]> => search(query);
