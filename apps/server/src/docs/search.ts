import type { SortedResult } from "fumadocs-core/search";
import { createFromSource } from "fumadocs-core/search/server";

import { docsSource } from "./source.ts";

const { search } = createFromSource(docsSource);

export const searchDocs = async (query: string): Promise<SortedResult[]> => search(query);
