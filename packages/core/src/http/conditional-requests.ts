export const ifNoneMatchIncludes = (header: string | undefined, etag: string) =>
  header?.split(",").some((candidate) => {
    const trimmed = candidate.trim();
    return trimmed === etag || trimmed === "*";
  }) === true;
