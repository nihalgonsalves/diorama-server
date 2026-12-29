import { fsRouter } from "waku";
import { unstable_defineRouter as defineRouter } from "waku/router/server";

import { nonceInterceptor, orgInterceptor, sessionInterceptor } from "./http/page-interceptors.ts";
import { nodeAdapter } from "./rsc/node-adapter.ts";

const { unstable_routerOptions: pages } = fsRouter(import.meta.glob("./pages/**/*.tsx"));

// Not in pages/_interceptors: the session interceptor needs the router's `resolve`.
export default nodeAdapter(
  defineRouter({
    ...pages,
    unstable_interceptors: [nonceInterceptor, sessionInterceptor(pages.resolve), orgInterceptor],
  }),
);
