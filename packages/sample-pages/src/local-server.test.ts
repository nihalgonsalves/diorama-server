import { describe, expect, it } from "vitest";

import { requireLocalUrl } from "./local-server.ts";

describe("requireLocalUrl", () => {
  it.for([
    "https://localhost:4000",
    "http://127.0.0.1:4000/mcp",
    "https://[::1]:4000",
    "https://a.content.localhost:4002",
  ])("accepts %s", (url) => {
    expect(requireLocalUrl(url, "server").href).toBe(new URL(url).href);
  });

  it.for([
    "https://diorama.example.com",
    "https://localhost.example.com",
    "https://localhost@example.com",
    "https://user:pass@localhost:4000",
    "localhost:4000",
    "",
  ])("refuses %j", (url) => {
    expect(() => requireLocalUrl(url, "server")).toThrow("must be on localhost");
  });
});
