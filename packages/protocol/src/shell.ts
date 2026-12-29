import * as z from "zod/mini";

export const secretPattern = /^[\w-]{43}$/;

export const maxReturnPathLength = 2048;

export const returnPathSchema = z.string().check(z.maxLength(maxReturnPathLength));

export const returnPathFrom = ({ pathname, search }: { pathname: string; search: string }) =>
  [`${pathname}${search}`, pathname].find(
    (candidate) => returnPathSchema.safeParse(candidate).success,
  ) ?? "/";

/**
 * Only what `location.hash` can return. URL parsers drop tabs and trailing spaces, so a looser hash
 * could turn into another one once it's in a URL.
 */
export const pageHashSchema = z
  .string()
  .check(z.maxLength(maxReturnPathLength), z.regex(/^(?:#[!-~]*)?$/));

/** JSON inside an inline `<script>`, which must not end the element early. */
export const scriptJson = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");
