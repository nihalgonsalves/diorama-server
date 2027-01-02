import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { expect, it } from "vitest";

import { config, startServer, testEnv } from "../test/testing.ts";

import { parseConfig } from "./config.ts";

const getDb = useTestDatabase();

const challengeUrl = new URL("/.well-known/openai-apps-challenge", config.publicUrl);

it("the domain's challenge is answered with only the token", async () => {
  const appFetch = await startServer(
    getDb,
    parseConfig({ ...testEnv, OPENAI_APPS_CHALLENGE: "the-token\n" }),
  );
  const response = await appFetch(challengeUrl);

  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
  await expect(response.text()).resolves.toBe("the-token");
});

it("there is no challenge without a token", async () => {
  const appFetch = await startServer(getDb);
  expect((await appFetch(challengeUrl)).status).toBe(404);
});
