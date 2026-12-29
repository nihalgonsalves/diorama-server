import type { ContentReader } from "@diorama-server/core/content/content-access";
import type { ByteRange } from "@diorama-server/core/content/file-store";
import { ifNoneMatchIncludes } from "@diorama-server/core/http/conditional-requests";
import type { Context } from "hono";
import { defineMiddleware } from "hono/handler";

import type { GetBrowserAssets } from "./browser-assets.ts";
import { requestedRange } from "./byte-range.ts";
import { pageTags, withPageTags } from "./inject-page-tags.ts";

export const notFound = (c: Context) => c.text("Not found", 404);

export const methodAllowed = defineMiddleware(async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    c.header("allow", "GET, HEAD");
    return c.text("Method not allowed", 405);
  }
  return next();
});

export const refuseHead = (c: Context) => {
  if (c.req.method !== "HEAD") return undefined;
  c.header("allow", "GET");
  return c.body(null, 405);
};

export type Resolved = NonNullable<Awaited<ReturnType<ContentReader["resolveDownloadToken"]>>>;

type Body = ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer> | undefined;

export const serveBody = async (
  c: Context,
  {
    etag,
    contentType,
    size,
    openBody,
    openRange,
    status = 200,
  }: {
    etag: string;
    contentType: string;
    size: number;
    openBody: () => Promise<Body>;
    openRange?: (range: ByteRange) => Promise<Body>;
    status?: 200 | 404;
  },
) => {
  if (status === 200) {
    c.header("etag", etag);
    if (ifNoneMatchIncludes(c.req.header("if-none-match"), etag)) return c.body(null, 304);
  }

  if (openRange) c.header("accept-ranges", "bytes");
  const ifRange = c.req.header("if-range");
  const requested =
    openRange && c.req.method === "GET" && (ifRange === undefined || ifRange === etag)
      ? requestedRange(c.req.header("range"), size)
      : undefined;
  if (requested?.outcome === "unsatisfiable") {
    c.header("content-range", `bytes */${size}`);
    return c.body(null, 416);
  }

  c.header("content-type", contentType);
  if (openRange && requested?.outcome === "range") {
    const { firstByte, lastByte } = requested.range;
    const part = await openRange(requested.range);
    if (part === undefined) return notFound(c);
    c.header("content-range", `bytes ${firstByte}-${lastByte}/${size}`);
    c.header("content-length", String(lastByte - firstByte + 1));
    return c.body(part, 206);
  }
  c.header("content-length", String(size));
  if (c.req.method === "HEAD") return c.body(null, status);
  const body = await openBody();
  if (body === undefined) return notFound(c);
  return c.body(body, status);
};

export const serveFile = async (c: Context, { file, openBody }: Resolved) =>
  serveBody(c, {
    etag: `"${file.sha256}"`,
    contentType: file.contentType,
    size: file.size,
    openBody,
    openRange: openBody,
  });

export const servePage = async (
  c: Context,
  { file, openBody }: Resolved,
  {
    parentOrigin,
    installable,
    browserAssets,
    status = 200,
  }: {
    parentOrigin: string | undefined;
    installable: boolean;
    browserAssets: GetBrowserAssets;
    status?: 200 | 404;
  },
) => {
  if (!file.contentType.startsWith("text/html")) {
    return serveFile(c, { file, openBody });
  }
  const { runtime, theme } = await browserAssets();
  const tags = pageTags({
    themeHref: theme.src,
    runtimeSrc: runtime.src,
    parentOrigin,
    installable,
  });
  return serveBody(c, {
    etag: `"${file.sha256}-runtime-${runtime.build}-theme-${theme.build}-${parentOrigin ?? (installable ? "installable" : "top")}"`,
    status,
    contentType: file.contentType,
    size: file.size + tags.byteLength,
    openBody: async () => {
      const body = await openBody();
      return body && withPageTags(body, tags);
    },
  });
};
