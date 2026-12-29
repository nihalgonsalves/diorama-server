import type { Context } from "hono";
import { defineMiddleware } from "hono/handler";

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

export const isFromAnotherSite = (c: Context) => {
  const site = c.req.header("sec-fetch-site");
  return site === "cross-site" || site === "same-site";
};

/**
 * Refuses unsafe methods unless the browser says the request came from this origin. Unlike
 * `hono/csrf`, this checks every content type and never falls back to `Origin`, so browsers
 * without `Sec-Fetch-Site` are refused.
 */
export const requireSameOrigin = ({ except }: { except: readonly string[] }) =>
  defineMiddleware(async (c, next) => {
    if (
      safeMethods.has(c.req.method) ||
      except.includes(c.req.path) ||
      c.req.header("sec-fetch-site") === "same-origin"
    ) {
      return next();
    }
    return c.text("Cross-origin request refused.", 403);
  });
