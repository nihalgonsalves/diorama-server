import { isIP } from "node:net";

import { createConcurrencyLimiter } from "@diorama-server/core/concurrency";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { z } from "zod";

const isJsonMediaType = (contentType: string | undefined) =>
  /^application\/([\w.-]+\+)?json$/i.test(contentType?.split(";")[0]?.trim() ?? "");

export type TransportRequest = {
  url: URL;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: Uint8Array<ArrayBuffer>;
};

export type TransportResponse = {
  status: number;
  contentType: string | undefined;
  text: () => Promise<string>;
  discard: () => Promise<void>;
};

/** Never follows redirects. Which addresses it can reach is up to the platform or a proxy. */
export type OutboundTransport = (limits: {
  maxBytes: number;
  timeoutMs: number;
}) => (request: TransportRequest) => Promise<TransportResponse>;

export type JsonFetcher = (url: URL, options: { sentFor: string }) => Promise<unknown>;

export class FetchCapacityError extends Error {}

type SafeRequest = Omit<TransportRequest, "url"> & {
  /** Who the request is for, so that one requester's slow hosts can't use up the capacity. */
  sentFor?: string | undefined;
};

/**
 * Makes requests to untrusted URLs: https on the default port only, no redirects, bounded in
 * time and size, and capped in fetches in flight overall, per host and per requester. Over a cap
 * it fails fast with `FetchCapacityError` rather than queueing, so slow hosts can't tie up the
 * server.
 */
type SafeRequesterOptions = {
  transport: OutboundTransport;
  maxBytes: number;
  timeoutMs: number;
  maxInFlight: number;
  maxInFlightPerHost: number;
  maxInFlightPerSentFor?: number;
};

export const createSafeRequester = ({
  transport,
  maxBytes,
  timeoutMs,
  maxInFlight,
  maxInFlightPerHost,
  maxInFlightPerSentFor = Infinity,
}: SafeRequesterOptions) => {
  const send = transport({ maxBytes, timeoutMs });
  const inFlight = createConcurrencyLimiter(maxInFlight);
  const inFlightPerHost = createConcurrencyLimiter(maxInFlightPerHost);
  const inFlightPerSentFor = createConcurrencyLimiter(maxInFlightPerSentFor);

  return async <Result>(
    url: URL,
    { sentFor, ...request }: SafeRequest,
    read: (response: TransportResponse) => Promise<Result>,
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
    return await read(await send({ url, ...request }));
  };
};

export type SafeRequester = ReturnType<typeof createSafeRequester>;

export const createSafeJsonFetcher = (options: SafeRequesterOptions): JsonFetcher => {
  const request = createSafeRequester(options);
  return async (url, { sentFor }) =>
    request(
      url,
      { method: "GET", headers: { accept: "application/json" }, sentFor },
      async ({ status, contentType, text, discard }) => {
        if (status !== 200 || !isJsonMediaType(contentType)) {
          await discard();
          throw new Error(`Fetching ${url.href} returned ${status}, not a JSON document`);
        }
        return jsonCodec(z.unknown()).decode(await text());
      },
    );
};
