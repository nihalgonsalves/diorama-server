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

it("a lookup that fails late doesn't replace one that succeeded meanwhile", async () => {
  captureLogs();
  const clientId = "https://client.example/metadata";
  const slow = Promise.withResolvers<unknown>();
  const document = {
    client_id: clientId,
    client_name: "Client",
    redirect_uris: ["https://client.example/callback"],
  };
  const answers = [slow.promise, Promise.resolve(document)];
  const resolve = createClientMetadataResolver(async () => answers.shift());
  const lookUp = async () => resolve(clientId, { sentFor: "203.0.113.1" });

  const failing = lookUp();
  await expect(lookUp()).resolves.toMatchObject({ clientId });
  slow.reject(new Error("timed out"));
  await expect(failing).resolves.toMatchObject({ clientId });
  await expect(lookUp()).resolves.toMatchObject({ clientId });
});
