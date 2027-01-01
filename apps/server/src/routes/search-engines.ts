import { Hono } from "hono";

import type { Config } from "../config.ts";
import type { Mode } from "../modes/mode.ts";

const sitemapPath = "/sitemap.xml";

const cacheControl = "public, max-age=3600";

export const createSearchEngineRoutes = ({
  config: { publicUrl, selfHostingDocsEnabled },
  orgKind,
}: {
  config: Config;
  orgKind: Mode["orgKind"];
}) =>
  new Hono()
    .get("/robots.txt", (c) =>
      c.text(`User-agent: *\nAllow: /\n\nSitemap: ${new URL(sitemapPath, publicUrl).href}\n`, 200, {
        "cache-control": cacheControl,
      }),
    )
    .get(sitemapPath, async (c) => {
      // Lazy, because only Waku's build can compile the docs.
      const { docsPagePaths } = await import("../docs/docs-index.ts");
      const locations = ["/", ...docsPagePaths({ orgKind, selfHostingDocsEnabled })].map(
        (path) => `  <url><loc>${new URL(path, publicUrl).href}</loc></url>`,
      );
      const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${locations.join("\n")}
</urlset>
`;
      return c.body(sitemap, 200, {
        "content-type": "application/xml; charset=utf-8",
        "cache-control": cacheControl,
      });
    });
