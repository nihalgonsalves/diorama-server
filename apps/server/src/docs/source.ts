import type { Org } from "@diorama-server/core/orgs/org-store";
import type { Node, Root } from "fumadocs-core/page-tree";
import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";

import { docsPath } from "../shared/docs.ts";

const docs = defineDocs({ dir: "content/docs" });

export const source = loader(docs.toFumadocsSource(), { baseUrl: docsPath });

type OrgKind = Org["kind"];

/** Pages read `props.orgKind` in `<show>`, to describe only the server that they are on. */
export const getDocsPage = (slugs: string[], orgKind: OrgKind) =>
  source.getPage(slugs, { props: { orgKind } });

export type DocsAudience = { orgKind: OrgKind; selfHostingDocsEnabled: boolean };

const selfHostingFolder = "self-hosting";

export const listedDocsSourceFor = ({ selfHostingDocsEnabled }: DocsAudience): typeof source => {
  const isListed = ({ slugs }: { slugs: string[] }) =>
    selfHostingDocsEnabled || slugs[0] !== selfHostingFolder;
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
