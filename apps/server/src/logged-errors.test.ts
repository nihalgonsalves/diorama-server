import { captureLogs } from "@diorama-server/logging/testing";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { expect, it } from "vitest";

import {
  callTool,
  config,
  connect,
  createTestOAuthClient,
  signInToApp,
  signInToMcp,
  startServer,
} from "../test/testing.ts";

const getDb = useTestDatabase();

const alice = "alice@example.com";
const userText = "what-a-person-wrote";

const logs = captureLogs();

const breakTable = async (table: string) =>
  getDb().$client.query(`ALTER TABLE ${table} RENAME TO broken_${table}`);

const expectFailureLoggedWithoutValues = (message: string) => {
  const output = logs.splice(0).join("");
  expect(output).toContain(message);
  expect(output).toContain("Failed query");
  expect(output).not.toContain(userText);
  expect(output).not.toContain("params");
};

it("a failed query's values aren't logged by tools, the API or routes", async () => {
  const appFetch = await startServer(getDb);
  const oauthClient = createTestOAuthClient();
  await signInToMcp(appFetch, oauthClient, alice);
  const client = await connect(oauthClient, appFetch);
  const { browse } = await signInToApp(appFetch, alice);

  await breakTable("dioramas");
  const listed = await callTool(client, "list_dioramas", { query: userText });
  expect(listed.isError).toBe(true);
  expectFailureLoggedWithoutValues('"tool":"list_dioramas"');
  await client.close();

  await breakTable("grants");
  const disconnected = await browse(new URL("/api/connected-apps/disconnect", config.publicUrl), {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify({ client_id: userText }),
  });
  expect(disconnected.response.status).toBe(500);
  expectFailureLoggedWithoutValues("API request failed");

  await breakTable("browser_sessions");
  const home = await browse(config.publicUrl);
  expect(home.response.status).toBe(500);
  expectFailureLoggedWithoutValues("Request answered");
});
