import { isDioramaPath, orgSlugIn } from "@diorama-server/core/orgs/org-paths";
import { tryGetContext } from "hono/context-storage";
import {
  getRequest,
  type HandlerInterceptor,
  requestNotFound,
  requestRedirect,
  unstable_parseRouterRequest as parseRouterRequest,
  unstable_setNonce as setNonce,
} from "waku/router/server";

import { signedOutPath } from "../auth/session.ts";
import { unsubscribedPath, unsubscribePath } from "../shared/invitations.ts";
import { loginPath, signInFromPagePath } from "../shared/shell.ts";

import { consentPath } from "./pages.ts";

type Resolve = (pathname: string, query: string) => Promise<unknown>;

const pagesWithoutSession: ReadonlySet<string> = new Set([
  signedOutPath,
  consentPath,
  loginPath,
  unsubscribePath,
  unsubscribedPath,
  "/404",
]);

export const nonceInterceptor: HandlerInterceptor = async (next) => {
  const page = tryGetContext()?.get("page");
  if (page) setNonce(page.nonce);
  return next();
};

/** Members of another org get a 404, so they cannot tell the org exists. */
export const orgInterceptor: HandlerInterceptor = async (next) => {
  const principal = tryGetContext()?.get("page").signedIn?.principal;
  if (!principal) return next();
  const request = parseRouterRequest(getRequest());
  const orgSlug =
    request?.type === "route" && !isDioramaPath(request.path) ? orgSlugIn(request.path) : undefined;
  if (orgSlug !== undefined && orgSlug !== principal.orgSlug) requestNotFound();
  return next();
};

export const sessionInterceptor =
  (resolve: Resolve): HandlerInterceptor =>
  async (next) => {
    // No Hono context during the build.
    const page = tryGetContext()?.get("page");
    if (!page || page.signedIn) return next();
    const request = parseRouterRequest(getRequest());
    if (request?.type !== "route" || pagesWithoutSession.has(request.path)) return next();
    if ((await resolve(request.path, request.query ?? "")) === null) return next();

    const query = request.query ? `?${request.query}` : "";
    // Absolute, so that a client navigation loads the sign-in as a document.
    requestRedirect(new URL(signInFromPagePath(`${request.path}${query}`), page.publicUrl), 303);
    return next();
  };
