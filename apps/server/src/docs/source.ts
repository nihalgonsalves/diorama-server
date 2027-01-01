import type { Org } from "@diorama-server/core/orgs/org-store";
import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";

import { docsPath } from "../shared/docs.ts";

const docs = defineDocs({ dir: "content/docs" });

export const source = loader(docs.toFumadocsSource(), { baseUrl: docsPath });

/** Pages read `props.orgKind` in `<show>`, to describe only the server that they are on. */
export const getDocsPage = (slugs: string[], orgKind: Org["kind"]) =>
  source.getPage(slugs, { props: { orgKind } });
