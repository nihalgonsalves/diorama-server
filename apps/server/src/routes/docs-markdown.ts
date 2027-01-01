import { Hono } from "hono";

import type { Config } from "../config.ts";
import { prefersMarkdown } from "../http/prefers-markdown.ts";
import type { Mode } from "../modes/mode.ts";
import { docsMarkdownPath, docsPagePath, docsPath } from "../shared/docs.ts";
import { projectSiteUrl } from "../shared/project-site.ts";

export const createDocsMarkdownRoute = ({
  config,
  mode: { orgKind, signUp },
}: {
  config: Config;
  mode: Pick<Mode, "orgKind" | "signUp">;
}) => {
  const server = {
    appName: config.appName,
    mcpUrl: config.mcpUrl.href,
    publicUrl: config.publicUrl,
    contentUrl: config.contentUrl,
  };
  return new Hono().get(`${docsPath}/*`, async (c, next) => {
    c.header("vary", "Accept", { append: true });
    if (signUp.type === "members-only") c.header("x-robots-tag", "noindex");
    const isNegotiated = prefersMarkdown(c.req.raw);
    const pagePath = docsPagePath(c.req.path);
    if (!isNegotiated && pagePath === c.req.path) return next();
    // Lazy, because only Waku's build can compile the docs.
    const { docsMarkdown } = await import("../docs/docs-markdown.ts");
    const slugs = pagePath.slice(docsPath.length).split("/").filter(Boolean);
    const page = await docsMarkdown(slugs, {
      orgKind,
      selfHostingDocsEnabled: config.selfHostingDocsEnabled,
      server,
    });
    if (page.type === "not-found") return next();
    if (page.type === "on-project-site") {
      return c.redirect(new URL(docsMarkdownPath(page.path), projectSiteUrl), 307);
    }
    return c.body(page.markdown, 200, {
      // Some browsers download text/markdown instead of showing it.
      "content-type": `${isNegotiated ? "text/markdown" : "text/plain"}; charset=utf-8`,
      "cache-control": "no-store",
      link: `<${new URL(page.path, config.publicUrl).href}>; rel="canonical"`,
    });
  });
};
