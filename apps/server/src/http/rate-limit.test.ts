import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeAll, describe, expect, it } from "vitest";

import { startServer, testEnv } from "../../test/testing.ts";
import { parseConfig } from "../config.ts";

import { rateLimitKey } from "./rate-limit.ts";

const getDb = useTestDatabase();

describe("rate limiting the OAuth endpoints", () => {
  let appFetch: typeof fetch;

  beforeAll(async () => {
    appFetch = await startServer(
      getDb,
      parseConfig({ ...testEnv, OAUTH_RATE_LIMIT_PER_MINUTE: "2" }),
    );
  });

  const register = async (forwardedFor: string) =>
    appFetch("https://localhost:4000/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": forwardedFor },
      body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:1234/callback"] }),
    });

  const logout = async () =>
    appFetch("https://localhost:4000/auth/logout", {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin", "x-forwarded-for": "203.0.113.3" },
    });

  it("limits each client address, ignoring addresses the client added itself", async () => {
    expect((await register("203.0.113.1")).status).toBe(201);
    expect((await register("198.51.100.9, 203.0.113.1")).status).toBe(201);
    expect((await register("198.51.100.10, 203.0.113.1")).status).toBe(429);
    expect((await register("203.0.113.2")).status).toBe(201);
  });

  it("sign-in endpoints share the limit", async () => {
    expect((await register("203.0.113.3")).status).toBe(201);
    expect((await logout()).status).toBe(303);
    expect((await logout()).status).toBe(429);
  });

  it.each([
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8::/64"],
    ["2001:0db8:0001:0002::", "2001:db8:1:2::/64"],
    ["::ffff:192.0.2.1", "192.0.2.1"],
    ["192.0.2.1", "192.0.2.1"],
  ])("%s is limited as %s", (address, key) => {
    expect(rateLimitKey(address)).toBe(key);
  });
});
