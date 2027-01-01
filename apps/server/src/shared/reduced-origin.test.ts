import { expect, it } from "vitest";

import { reducedOriginPattern, reduceOrigin } from "./reduced-origin.ts";

it.each([
  ["https://claude.ai", "https://claude.ai"],
  ["https://3f9c0a.claudemcpcontent.com", "https://claudemcpcontent.com"],
  ["https://a.b.example.com:8443", "https://example.com"],
  ["http://localhost:6274", "http://localhost"],
  ["app://localhost", "app://localhost"],
  ["http://192.168.1.20:4000", "http://"],
  ["http://[fe80::1]:4000", "http://"],
  ["https://alices-laptop", "https://"],
  ["http://alices-macbook.local:8080", "http://"],
  ["http://alices-macbook.lan", "http://"],
  ["https://chat.alice.internal", "https://"],
  ["https://alices-macbook.home.arpa", "https://"],
  ["https://3f9c0a.localhost", "https://"],
  ["https://local.example", "https://local.example"],
  ["vscode-webview://0k3m2n1p4q5r6s7t8u9v", "vscode-webview://"],
  ["moz-extension://0b9c6b0e-7c1f-4a55-9a67-0f2d6c1b7f11", "moz-extension://"],
  ["file://", "file://"],
  ["null", "null"],
  ["not an origin", "unknown"],
])("reduces %s to %s", (origin, reduced) => {
  expect(reduceOrigin(origin)).toBe(reduced);
  expect(reduced).toMatch(reducedOriginPattern);
});

it.each([
  "https://3f9c0a.claudemcpcontent.com",
  "http://192.168.1.20",
  "https://alices-laptop",
  "http://alices-macbook.local",
  "http://alices-macbook.lan",
  "https://alice.internal",
  "https://home.arpa",
  "https://3f9c0a.localhost",
])("doesn't take %s for a reduced origin", (origin) => {
  expect(origin).not.toMatch(reducedOriginPattern);
});
