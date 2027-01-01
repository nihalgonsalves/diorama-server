import { type Org, orgKinds } from "@diorama-server/core/orgs/org-store";
import type { Node, Root } from "fumadocs-core/page-tree";
import { loader } from "fumadocs-core/source";
import { pageSchema } from "fumadocs-core/source/schema";
import { defineDocs } from "fumadocs-mdx/macro";
import type { MDXComponents } from "mdx/types";
import { z } from "zod";

import { docsPath } from "../shared/docs.ts";
import { listFormat } from "../shared/locale.ts";
import { projectSiteUrl } from "../shared/project-site.ts";
import { supportedApps } from "../shared/supported-apps.ts";

const docs = defineDocs({
  dir: "content/docs",
  docs: {
    schema: pageSchema.extend({
      description: z.string(),
      onlyForOrgs: z.enum(orgKinds).optional(),
    }),
  },
});

export const source = loader(docs.toFumadocsSource(), { baseUrl: docsPath });

type OrgKind = Org["kind"];

const appsWithViews = listFormat.format(
  supportedApps.filter(({ shows }) => shows === "in-chat").map(({ name }) => name),
);

export type DocsAudience = { orgKind: OrgKind; selfHostingDocsEnabled: boolean };

const selfHostingFolder = "self-hosting";

const isServedHere = ({ slugs }: { slugs: string[] }, { selfHostingDocsEnabled }: DocsAudience) =>
  selfHostingDocsEnabled || !slugs.includes(selfHostingFolder);

/** Pages read `props.orgKind` in `<show>`, to describe only the server that they are on. */
export const getDocsPage = (slugs: string[], orgKind: OrgKind, components?: MDXComponents) =>
  source.getPage(slugs, { props: { orgKind, appsWithViews, ...(components && { components }) } });

export type DocsContentPage = NonNullable<ReturnType<typeof getDocsPage>>;

export const findDocsPage = (
  slugs: string[],
  audience: DocsAudience,
  components?: MDXComponents,
):
  | { type: "found"; page: DocsContentPage }
  | { type: "on-project-site"; path: string }
  | { type: "not-found" } => {
  const page = getDocsPage(slugs, audience.orgKind, components);
  if (!page) return { type: "not-found" };
  return isServedHere(page, audience)
    ? { type: "found", page }
    : { type: "on-project-site", path: page.url };
};

export const resolveDocsHref = (href: string, page: DocsContentPage, audience: DocsAudience) => {
  const resolved = source.resolveHref(href, page);
  const target = source.getPageByHref(resolved)?.page;
  return target && !isServedHere(target, audience)
    ? new URL(resolved, projectSiteUrl).href
    : resolved;
};

export const listedDocsSourceFor = (audience: DocsAudience): typeof source => {
  const isListed = (page: { slugs: string[]; data: { onlyForOrgs?: OrgKind | undefined } }) =>
    (page.data.onlyForOrgs === undefined || page.data.onlyForOrgs === audience.orgKind) &&
    isServedHere(page, audience);
  const listedNodes = (nodes: Node[]): Node[] =>
    nodes.flatMap((node) => {
      if (node.type === "folder") {
        const children = listedNodes(node.children);
        return children.length ? Object.assign({}, node, { children }) : [];
      }
      const page = node.type === "page" ? source.getNodePage(node) : undefined;
      return page && !isListed(page) ? [] : node;
    });
  return {
    ...source,
    getPages: () => source.getPages().filter(isListed),
    getPageTree: (): Root => {
      const tree = source.getPageTree();
      return { ...tree, children: listedNodes(tree.children) };
    },
  };
};
