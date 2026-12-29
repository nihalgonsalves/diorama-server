import type { Context } from "hono";
import { matchedRoutes } from "hono/route";

const specificity = (route: string) => route.replace(/\/\*$/, "").length;

/** After `next()`, `routePath(c)` is the middleware's own route, and `routePath(c, -1)` may be a catch-all that didn't answer. */
export const mostSpecificRoute = (c: Context) =>
  matchedRoutes(c)
    .map(({ path }) => path)
    .reduce((best, route) => (specificity(route) > specificity(best) ? route : best));
