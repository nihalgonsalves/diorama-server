import { Agent, ProxyAgent } from "undici";

import type { OutboundTransport } from "./safe-fetch.ts";

/** Without a proxy that refuses private addresses, such as Smokescreen, it can reach the server's own network. */
export const undiciTransport =
  (egressProxy: URL | undefined): OutboundTransport =>
  ({ maxBytes, timeoutMs }) => {
    const limits = {
      connect: { timeout: timeoutMs },
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
      maxResponseSize: maxBytes,
    };
    const dispatcher = egressProxy
      ? new ProxyAgent({ ...limits, uri: egressProxy.href })
      : new Agent(limits);

    return async ({ url, ...request }) => {
      const { statusCode, headers, body } = await dispatcher.request({
        origin: url.origin,
        path: `${url.pathname}${url.search}`,
        ...request,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const contentType = headers["content-type"];
      return {
        status: statusCode,
        contentType: typeof contentType === "string" ? contentType : undefined,
        text: async () => body.text(),
        discard: async () => body.dump(),
      };
    };
  };
