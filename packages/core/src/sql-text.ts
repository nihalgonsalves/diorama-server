const stringLiteral = /'(?:[^']|'')*'/g;

/** SQLite's page data queries have the names of fields, which people choose, as literals. */
export const withoutLiterals = (query: string) => query.replaceAll(stringLiteral, "?");
