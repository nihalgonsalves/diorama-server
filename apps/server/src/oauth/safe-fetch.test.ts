import { describe, expect, inject, it } from "vitest";

import { createSafeJsonFetcher, FetchCapacityError } from "./safe-fetch.ts";
import { undiciTransport } from "./undici-transport.ts";

describe("fetching untrusted URLs through the egress proxy", () => {
  const fetchJson = createSafeJsonFetcher({
    transport: undiciTransport(new URL(inject("egressProxy"))),
    maxBytes: 1024,
    timeoutMs: 5000,
    maxInFlight: 10,
    maxInFlightPerHost: 10,
    maxInFlightPerSentFor: 2,
  });

  const fetchPrivate = async (sentFor: string) =>
    fetchJson(new URL("https://localhost/client.json"), { sentFor });
  const refusedByProxy = /Proxy response \(407\)/;

  it.each([
    "http://example.com/client.json",
    "https://example.com:8443/client.json",
    "https://user:password@example.com/client.json",
    "https://127.0.0.1/client.json",
    "https://[::1]/client.json",
  ])("refuses %s before connecting", async (url) => {
    await expect(fetchJson(new URL(url), { sentFor: "a" })).rejects.toThrow(/^Refusing to fetch/);
  });

  it("the proxy refuses a host that resolves to a private address", async () => {
    await expect(fetchPrivate("a")).rejects.toThrow(refusedByProxy);
  });

  it("limits each requester's fetches in flight separately", async () => {
    await Promise.all([
      expect(fetchPrivate("a")).rejects.toThrow(refusedByProxy),
      expect(fetchPrivate("a")).rejects.toThrow(refusedByProxy),
      expect(fetchPrivate("a")).rejects.toThrow(FetchCapacityError),
      expect(fetchPrivate("b")).rejects.toThrow(refusedByProxy),
    ]);
    await expect(fetchPrivate("a")).rejects.toThrow(refusedByProxy);
  });
});
