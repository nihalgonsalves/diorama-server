import { archiveFormat } from "@diorama-server/core/content/version-archive";
import type { Services } from "@diorama-server/core/services";
import { zValidator } from "@hono/zod-validator";
import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";

import type { SessionEnv } from "../auth/session.ts";
import { serveBody } from "../http/serve-body.ts";
import { dioramaUuidSchema, versionUuidSchema } from "../shared/diorama-tools.ts";
import { downloadRoute } from "../shared/downloads.ts";

const paramsSchema = z.object({
  orgSlug: z.string(),
  dioramaId: dioramaUuidSchema,
  versionId: versionUuidSchema,
});

const unsafeInFileNames = /[\p{Cc}\\/:*?"<>|]+/gu;

const attachmentFor = (title: string) => {
  const base = title
    .replaceAll(unsafeInFileNames, " ")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .replace(/^\.+/u, "");
  const name = `${base || "diorama"}.tar`;
  const ascii = name.replaceAll(/[^\x20-\x7E]/g, "_");
  const encoded = encodeURIComponent(name).replaceAll(
    /['()]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
};

export const createDownloadRoutes = ({
  requireSession,
  dioramasFor,
}: {
  requireSession: MiddlewareHandler<SessionEnv>;
  dioramasFor: Services["dioramasFor"];
}) =>
  new Hono<SessionEnv>().get(
    downloadRoute,
    requireSession,
    zValidator("param", paramsSchema, async (result, c) =>
      result.success ? undefined : c.notFound(),
    ),
    async (c) => {
      const { orgSlug, dioramaId, versionId } = c.req.valid("param");
      if (orgSlug !== c.var.principal.orgSlug) return c.notFound();
      const archive = await dioramasFor(c.var.principal).archive(dioramaId, versionId);
      if (!archive) return c.notFound();
      c.header("cache-control", "private, no-cache");
      c.header("content-disposition", attachmentFor(archive.title));
      return serveBody(c, {
        etag: `"${archiveFormat}-${versionId}"`,
        contentType: "application/x-tar",
        size: archive.size,
        openBody: archive.openBody,
      });
    },
  );
