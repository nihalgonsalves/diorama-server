import { z } from "zod";

const pathSegment = /^[\w.~-]+$/;

export const reservedPathSegment = "_diorama";

const reservedFirstSegments: readonly string[] = [reservedPathSegment, "_headers", "_redirects"];

export const dioramaPathSchema = z
  .string()
  .max(256)
  .refine(
    (path) =>
      path
        .split("/")
        .every((segment) => pathSegment.test(segment) && segment !== "." && segment !== ".."),
    "Paths are relative, separated by /, and use only letters, digits and . _ ~ -",
  )
  .refine(
    (path) => !reservedFirstSegments.includes(path.split("/")[0] ?? ""),
    `Paths may not start with ${reservedFirstSegments.join(", ")}: these names are reserved`,
  );

export const problemWithPath = (path: string) => {
  const reason = dioramaPathSchema.safeParse(path).error?.issues[0]?.message;
  return reason === undefined ? undefined : `${path} is not a valid path: ${reason}`;
};

export const entryFile = "index.html";
export const notFoundPage = "404.html";

/** Sorts by UTF-16 code unit. The order is the same in every list, whatever the collation of the database. */
export const byPath = <File extends { path: string }>(files: readonly File[]) =>
  files.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

export const filePathFrom = (pathname: string) => {
  const segments = pathname.slice(1).split("/");
  let decoded: string[];
  try {
    decoded = segments.map((segment) => decodeURIComponent(segment));
  } catch {
    return undefined;
  }
  if (decoded.some((segment) => segment.includes("/"))) return undefined;
  if (decoded.at(-1) === "") decoded[decoded.length - 1] = entryFile;
  const path = decoded.join("/");
  return dioramaPathSchema.safeParse(path).success ? path : undefined;
};

const pageOrigin = "https://page.invalid";

export const dioramaPathOf = (reference: string) => {
  const url = URL.parse(reference, `${pageOrigin}/`);
  return url?.origin === pageOrigin ? filePathFrom(url.pathname) : undefined;
};
