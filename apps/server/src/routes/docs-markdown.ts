import { isMarkdownPreferred } from "fumadocs-core/negotiation";
import { Hono } from "hono";

import type { Config } from "../config.ts";
import type { Mode } from "../modes/mode.ts";
import { docsPagePath, docsPath } from "../shared/docs.ts";

const markdownMediaTypes = ["text/markdown", "text/x-markdown"];

export const createDocsMarkdownRoute = ({
  config,
  mode: { orgKind, signUp },
}: {
  config: Config;
  mode: Pick<Mode, "orgKind" | "signUp">;
}) => {
  const server = { appName: config.appName, mcpUrl: config.mcpUrl.href };
  return new Hono().get(`${docsPath}/*`, async (c, next) => {
    c.header("vary", "Accept", { append: true });
    if (signUp.type === "members-only") c.header("x-robots-tag", "noindex");
    const prefersMarkdown = isMarkdownPreferred(c.req.raw, { markdownMediaTypes });
    const pagePath = docsPagePath(c.req.path);
    if (!prefersMarkdown && pagePath === c.req.path) return next();
    // Lazy, because only Waku's build can compile the docs.
    const { docsMarkdown } = await import("../docs/docs-markdown.ts");
    const slugs = pagePath.slice(docsPath.length).split("/").filter(Boolean);
    const page = await docsMarkdown(slugs, { orgKind, server });
    if (page.type === "not-found") return next();
    return c.body(page.markdown, 200, {
      // Some browsers download text/markdown instead of showing it.
      "content-type": `${prefersMarkdown ? "text/markdown" : "text/plain"}; charset=utf-8`,
      "cache-control": "no-store",
      link: `<${new URL(page.path, config.publicUrl).href}>; rel="canonical"`,
    });
  });
};
