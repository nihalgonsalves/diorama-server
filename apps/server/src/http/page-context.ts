import { getContext } from "hono/context-storage";

import type { PageContext } from "./pages.ts";

declare module "hono" {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- merged with Hono's own
  interface ContextVariableMap {
    page: PageContext;
  }
}

export const pageContext = () => getContext().get("page");

export const signedInPageContext = () => {
  const { signedIn, ...page } = pageContext();
  if (!signedIn) throw new Error("The session interceptor let a page render without a session");
  return { ...page, ...signedIn };
};
