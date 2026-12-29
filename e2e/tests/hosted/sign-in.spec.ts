import { listDioramasOutputSchema } from "@diorama-server/server/shared/diorama-tools";
import type { Client } from "@modelcontextprotocol/client";

import { alice, bob, carol, expect, test } from "../../src/fixtures.ts";
import { hostedTarget, signInWithGoogle } from "../../src/hosted.ts";
import { beginMcpSignIn, callTool, connectMcp, publish } from "../../src/mcp.ts";

const search = async (client: Client, query: string) =>
  (await callTool(client, listDioramasOutputSchema, "list_dioramas", { query })).dioramas;

test("a person connects a client without visiting the app first, and only they can open what it publishes", async ({
  page,
  browser,
}) => {
  const { client } = await connectMcp(browser, alice, { target: hostedTarget });
  const title = `Hosted ${crypto.randomUUID()}`;
  const { url } = await publish(client, "<!doctype html><h1>Mine</h1>", title);
  expect(await search(client, title)).toHaveLength(1);
  await client.close();

  await page.goto(url);
  await signInWithGoogle(page, alice);
  await expect(page).toHaveURL(url);
  await expect(page).toHaveTitle(new RegExp(title));

  await using otherContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const other = await otherContext.newPage();
  await other.goto(url);
  await signInWithGoogle(other, bob);
  await expect(other).toHaveURL(url);
  await expect(other.getByRole("heading", { name: "Not found" })).toBeVisible();

  const { client: othersClient } = await connectMcp(browser, bob, { target: hostedTarget });
  expect(await search(othersClient, title)).toEqual([]);
  await othersClient.close();
});

test("a person can change the account before they allow a client", async ({ page }) => {
  const { startAt } = await beginMcpSignIn(undefined, hostedTarget);
  await page.goto(startAt.href);
  await signInWithGoogle(page, bob);
  await expect(page.getByRole("main")).toContainText(`Acts as${bob}`);

  await page.getByRole("link", { name: "Change account" }).click();
  await expect(page.getByRole("link", { name: "Continue with Google" })).toContainText("Last used");
  await signInWithGoogle(page, carol);
  await expect(page.getByRole("main")).toContainText(`Acts as${carol}`);
  await expect(page.getByRole("main")).toContainText(`stays signed in as ${bob}`);
});

test("the GitHub link leads to GitHub", async ({ page }) => {
  await page.goto("/");
  const link = page.getByRole("link", { name: "Continue with GitHub" });

  const response = await page.request.get((await link.getAttribute("href")) ?? "", {
    maxRedirects: 0,
  });
  const redirect = new URL(response.headers()["location"] ?? "");
  expect(redirect.origin + redirect.pathname).toBe("https://github.com/login/oauth/authorize");
});
