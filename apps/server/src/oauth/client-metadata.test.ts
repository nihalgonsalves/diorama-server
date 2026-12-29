import { captureLogs } from "@diorama-server/logging/testing";
import { expect, it } from "vitest";

import { createClientMetadataResolver } from "./client-metadata.ts";

it("a document with thousands of mistakes makes a short log line", async () => {
  const logs = captureLogs();
  const resolve = createClientMetadataResolver(async () => ({
    token_endpoint_auth_methods_supported: Array.from({ length: 2000 }, () => 1),
  }));

  await expect(
    resolve("https://client.example/metadata", { sentFor: "203.0.113.1" }),
  ).resolves.toBeUndefined();
  expect(logs.join("")).toContain("A client metadata document could not be used");
  expect(logs.join("").length).toBeLessThan(2000);
});
