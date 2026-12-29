import { ifNoneMatchIncludes } from "@diorama-server/core/http/conditional-requests";
import type { Context } from "hono";

export const serveBody = async (
  c: Context,
  {
    etag,
    contentType,
    size,
    openBody,
  }: {
    etag: string;
    contentType: string;
    size: number;
    openBody: () => Promise<ReadableStream<Uint8Array>>;
  },
) => {
  c.header("etag", etag);
  if (ifNoneMatchIncludes(c.req.header("if-none-match"), etag)) return c.body(null, 304);
  c.header("content-type", contentType);
  c.header("content-length", String(size));
  if (c.req.method === "HEAD") return c.body(null, 200);
  return c.body(await openBody(), 200);
};
