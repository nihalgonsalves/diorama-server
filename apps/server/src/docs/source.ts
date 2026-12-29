import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";

import { docsPath } from "../shared/docs.ts";

const docs = defineDocs({ dir: "content/docs" });

export const docsSource = loader(docs.toFumadocsSource(), { baseUrl: docsPath });
