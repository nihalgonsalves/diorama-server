import { fsRouter } from "waku";
import { unstable_defineRouter as defineRouter } from "waku/router/server";

import { platformAdapter } from "#platform-adapter";

import { nonceInterceptor, orgInterceptor, sessionInterceptor } from "./http/page-interceptors.ts";

const { unstable_routerOptions: pages } = fsRouter(import.meta.glob("./pages/**/*.{ts,tsx}"));

// Not in pages/_interceptors: the session interceptor needs the router's `resolve`.
export default platformAdapter(
  defineRouter({
    ...pages,
    unstable_interceptors: [nonceInterceptor, sessionInterceptor(pages.resolve), orgInterceptor],
  }),
);
