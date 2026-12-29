import { isIP } from "node:net";

import { createConcurrencyLimiter } from "@diorama-server/core/concurrency";
import { Agent, type Dispatcher, ProxyAgent } from "undici";

const isJsonMediaType = (contentType: string | string[] | undefined) =>
  typeof contentType === "string" &&
  /^application\/([\w.-]+\+)?json$/i.test(contentType.split(";")[0]?.trim() ?? "");

export type JsonFetcher = (url: URL, options: { sentFor: string }) => Promise<unknown>;

export class FetchCapacityError extends Error {}

type SafeRequest = {
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: Uint8Array;
  /** Who the request is for, so that one requester's slow hosts can't use up the capacity. */
  sentFor?: string | undefined;
};

/**
 * Makes requests to untrusted URLs: https on the default port only, no redirects, bounded in
 * time and size, and capped in fetches in flight overall, per host and per requester. Over a cap
 * it fails fast with `FetchCapacityError` rather than queueing, so slow hosts can't tie up the
 * server.
 * Which addresses it may reach is up to `egressProxy` (for example Smokescreen); without one, it
 * connects directly, so only use that where the platform has no private network.
 */
type SafeRequesterOptions = {
  egressProxy: URL | undefined;
  maxBytes: number;
  timeoutMs: number;
  maxInFlight: number;
  maxInFlightPerHost: number;
  maxInFlightPerSentFor?: number;
};

export const createSafeRequester = ({
  egressProxy,
  maxBytes,
  timeoutMs,
  maxInFlight,
  maxInFlightPerHost,
  maxInFlightPerSentFor = Infinity,
}: SafeRequesterOptions) => {
  const limits = {
    connect: { timeout: timeoutMs },
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs,
    maxResponseSize: maxBytes,
  };
  const dispatcher = egressProxy
    ? new ProxyAgent({ ...limits, uri: egressProxy.href })
    : new Agent(limits);

  const inFlight = createConcurrencyLimiter(maxInFlight);
  const inFlightPerHost = createConcurrencyLimiter(maxInFlightPerHost);
  const inFlightPerSentFor = createConcurrencyLimiter(maxInFlightPerSentFor);

  return async <Result>(
    url: URL,
    { sentFor, ...request }: SafeRequest,
    read: (response: Dispatcher.ResponseData) => Promise<Result>,
  ): Promise<Result> => {
    if (
      url.protocol !== "https:" ||
      url.port !== "" ||
      url.username !== "" ||
      url.password !== ""
    ) {
      throw new Error(`Refusing to fetch ${url.href}: only https on the default port is allowed`);
    }
    if (isIP(url.hostname.replace(/^\[(.*)\]$/, "$1")) !== 0) {
      throw new Error(`Refusing to fetch ${url.href}: IP addresses are not allowed`);
    }

    await using overall = await inFlight.acquire("all");
    await using forHost = await inFlightPerHost.acquire(url.host);
    await using forRequester =
      sentFor === undefined ? undefined : await inFlightPerSentFor.acquire(sentFor);
    if ([overall, forHost, forRequester].some((slot) => slot?.outcome === "at-capacity")) {
      throw new FetchCapacityError(`Too many fetches in flight; not fetching ${url.href}`);
    }
    const response = await dispatcher.request({
      origin: url.origin,
      path: `${url.pathname}${url.search}`,
      ...request,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return await read(response);
  };
};

export type SafeRequester = ReturnType<typeof createSafeRequester>;

export const createSafeJsonFetcher = (options: SafeRequesterOptions): JsonFetcher => {
  const request = createSafeRequester(options);
  return async (url, { sentFor }) =>
    request(
      url,
      { method: "GET", headers: { accept: "application/json" }, sentFor },
      async ({ statusCode, headers, body }) => {
        if (statusCode !== 200 || !isJsonMediaType(headers["content-type"])) {
          await body.dump();
          throw new Error(`Fetching ${url.href} returned ${statusCode}, not a JSON document`);
        }
        return body.json();
      },
    );
};
