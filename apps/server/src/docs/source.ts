import { type Org, orgKinds } from "@diorama-server/core/orgs/org-store";
import type { Node, Root } from "fumadocs-core/page-tree";
import { loader } from "fumadocs-core/source";
import { pageSchema } from "fumadocs-core/source/schema";
import { defineDocs } from "fumadocs-mdx/macro";
import type { MDXComponents } from "mdx/types";
import { z } from "zod";

import { docsPath } from "../shared/docs.ts";
import { listFormat } from "../shared/locale.ts";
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

/** Pages read `props.orgKind` in `<show>`, to describe only the server that they are on. */
export const getDocsPage = (slugs: string[], orgKind: OrgKind, components?: MDXComponents) =>
  source.getPage(slugs, { props: { orgKind, appsWithViews, ...(components && { components }) } });

export type DocsAudience = { orgKind: OrgKind; selfHostingDocsEnabled: boolean };

const selfHostingFolder = "self-hosting";

export const listedDocsSourceFor = ({
  orgKind,
  selfHostingDocsEnabled,
}: DocsAudience): typeof source => {
  const isListed = ({
    slugs,
    data,
  }: {
    slugs: string[];
    data: { onlyForOrgs?: OrgKind | undefined };
  }) =>
    (data.onlyForOrgs === undefined || data.onlyForOrgs === orgKind) &&
    (selfHostingDocsEnabled || !slugs.includes(selfHostingFolder));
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
