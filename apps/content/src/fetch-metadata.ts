import type { Context } from "hono";

/**
 * Only same-origin requests and navigations: without a Public Suffix List entry all content
 * hosts are one site, so another diorama's requests would otherwise carry this host's cookie.
 * Service workers could keep serving content after access is revoked.
 */
export const fetchMetadataAllows = (c: Context) => {
  const site = c.req.header("sec-fetch-site");
  const mode = c.req.header("sec-fetch-mode");
  const dest = c.req.header("sec-fetch-dest");
  if (c.req.header("service-worker") !== undefined || dest === "serviceworker") return false;
  return site === "same-origin" || site === "none" || mode === "navigate";
};

export const isSameOrigin = (c: Context) => c.req.header("sec-fetch-site") === "same-origin";

export const documentNavigation = (c: Context) => {
  if (c.req.header("sec-fetch-mode") !== "navigate") return undefined;
  const dest = c.req.header("sec-fetch-dest");
  return dest === "document" || dest === "iframe" ? dest : undefined;
};

/** From the address bar, a bookmark, another app or a browser tool: no page sent the browser here. */
export const openedDirectly = (c: Context) =>
  c.req.header("sec-fetch-site") === "none" && documentNavigation(c) === "document";
