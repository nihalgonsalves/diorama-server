import { mostSpecificRoute } from "@diorama-server/logging/most-specific-route";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import type { MiddlewareHandler } from "hono";

import { inSpan } from "./spans.ts";

/** Records the route, not the path. Paths have file names, and queries have sign-in tokens. */
export const traceRequests = (): MiddlewareHandler => async (c, next) => {
  const { method } = c.req;
  await inSpan(method, { kind: SpanKind.SERVER, root: true }, async (span) => {
    await next();
    const route = mostSpecificRoute(c);
    const { status } = c.res;
    span.updateName(`${method} ${route}`);
    span.setAttributes({
      "http.request.method": method,
      "http.route": route,
      "http.response.status_code": status,
    });
    if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
  });
};
