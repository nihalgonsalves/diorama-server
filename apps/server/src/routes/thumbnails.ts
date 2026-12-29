import type { Services } from "@diorama-server/core/services";
import { zValidator } from "@hono/zod-validator";
import { Hono, type MiddlewareHandler } from "hono";
import { defineMiddleware } from "hono/handler";
import { z } from "zod";

import type { SessionEnv } from "../auth/session.ts";
import { serveBody } from "../http/serve-body.ts";
import { dioramaUuidSchema, versionUuidSchema } from "../shared/diorama-tools.ts";
import { thumbnailRoute } from "../shared/thumbnails.ts";

const paramsSchema = z.object({ dioramaId: dioramaUuidSchema, versionId: versionUuidSchema });

/** No scripts, even in an SVG opened on its own, and nothing it could load. */
const imagePolicy =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox";

/** Dioramas' bytes on the app origin may load only as `<img>`: navigating to one is refused. */
const imageRequestsOnly = defineMiddleware(async (c, next) =>
  c.req.header("sec-fetch-dest") === "image" ? next() : c.notFound(),
);

export const createThumbnailRoutes = ({
  requireSession,
  dioramasFor,
}: {
  requireSession: MiddlewareHandler<SessionEnv>;
  dioramasFor: Services["dioramasFor"];
}) =>
  new Hono<SessionEnv>().get(
    thumbnailRoute,
    imageRequestsOnly,
    requireSession,
    zValidator("param", paramsSchema, async (result, c) =>
      result.success ? undefined : c.notFound(),
    ),
    async (c) => {
      const { dioramaId, versionId } = c.req.valid("param");
      const thumbnail = await dioramasFor(c.var.principal).thumbnail(dioramaId, versionId);
      if (!thumbnail) return c.notFound();
      const { file } = thumbnail;
      c.header("cache-control", "private, no-cache");
      c.header("content-security-policy", imagePolicy);
      return serveBody(c, {
        etag: `"${file.sha256}"`,
        contentType: file.contentType,
        size: file.size,
        openBody: thumbnail.stream,
      });
    },
  );
