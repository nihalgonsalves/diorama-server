import { getContext } from "hono/context-storage";

export const pageContext = () => getContext().get("page");

export const signedInPageContext = () => {
  const { signedIn, ...page } = pageContext();
  if (!signedIn) throw new Error("The session interceptor let a page render without a session");
  return { ...page, ...signedIn };
};
