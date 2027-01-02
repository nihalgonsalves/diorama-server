import { archivedStateSchema } from "@diorama-server/server/shared/diorama-tools";
import type { Page } from "@playwright/test";

import { expect, test } from "../../src/fixtures.ts";
import { addGuest, hostedTarget, signInWithGitHub } from "../../src/hosted.ts";
import { callTool, connectMcp, publish } from "../../src/mcp.ts";
import { listTab } from "../../src/menus.ts";
import { stacks } from "../../src/stack.ts";

const { appUrl } = stacks.hosted;
const target = { ...hostedTarget, signIn: signInWithGitHub };
const firstPage = "<!doctype html><h1>First</h1>";

const openLibrary = async (page: Page, person: string) => {
  await page.goto(new URL("/auth/sign-in?return_to=/", appUrl).href);
  await signInWithGitHub(page, person);
  await expect(page).toHaveURL(/\/org\//);
};

test("a new person's library follows them from connecting an app to their first page", async ({
  page,
  browser,
}) => {
  const person = `person-${crypto.randomUUID()}`;
  await openLibrary(page, person);
  const steps = page.getByRole("region", { name: "Make a diorama" });
  const search = page.getByRole("searchbox", { name: "Search library" });
  await expect(steps).toBeVisible();
  await expect(search).toBeHidden();
  await expect(steps.getByRole("link", { name: "Claude" })).toHaveAttribute(
    "href",
    new RegExp(encodeURIComponent(new URL("/mcp", appUrl).href)),
  );
  await expect(steps.getByText("Make a diorama to plan my week.")).toBeHidden();
  await steps.getByRole("button", { name: "Other app" }).click();
  const otherApp = page.getByRole("dialog", { name: "Connect your app" });
  await expect(otherApp).toContainText(new URL("/mcp", appUrl).href);
  await otherApp.getByRole("button", { name: "Done" }).click();
  await page.evaluate(() => Object.assign(window, { sameDocument: true }));
  await steps.getByRole("button", { name: "Claude Code" }).click();
  const instructions = page.getByRole("dialog", { name: "Connect Claude Code" });
  await expect(instructions).toBeVisible();

  const { client, provider } = await connectMcp(browser, person, { target });
  await expect(
    page.getByText(`${provider.clientMetadata.client_name ?? ""} is connected`),
  ).toBeVisible();
  await expect(instructions).toBeVisible();
  await instructions.getByRole("button", { name: "Done" }).click();
  await expect(steps.getByText("Make a diorama to plan my week.")).toBeVisible();
  await expect(steps.getByRole("link", { name: "Claude" })).toBeHidden();
  await steps.getByRole("button", { name: "Connect another app" }).click();
  await expect(steps.getByRole("link", { name: "Claude" })).toBeVisible();

  const title = `First ${crypto.randomUUID()}`;
  const { id } = await publish(client, firstPage, title);
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await expect(steps).toBeHidden();
  await expect(search).toBeVisible();
  expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);

  await callTool(client, archivedStateSchema, "archive_diorama", { diorama_id: id });
  await client.close();
  await expect(steps).toBeVisible();
  await expect(search).toBeVisible();
  await page.reload();
  await expect(steps).toBeVisible();
  await expect(search).toBeVisible();
});

test("a library that can't follow changes stays as it is, and recovers", async ({
  page,
  browser,
}) => {
  const streams = "**/api/connected-apps/events";
  let refusals = 0;
  await page.route(streams, async (route) => {
    refusals += 1;
    await route.fulfill({ status: 500 });
  });
  const person = `person-${crypto.randomUUID()}`;
  await openLibrary(page, person);
  const steps = page.getByRole("region", { name: "Make a diorama" });
  await steps.getByRole("button", { name: "Claude Code" }).click();
  const instructions = page.getByRole("dialog", { name: "Connect Claude Code" });
  await expect(instructions).toBeVisible();
  await expect.poll(() => refusals, { timeout: 15_000 }).toBeGreaterThan(1);
  await expect(instructions).toBeVisible();
  await page.unroute(streams);

  const { client } = await connectMcp(browser, person, { target });
  await client.close();
  await expect(page.getByText(/ is connected$/)).toBeVisible({ timeout: 10_000 });
  await expect(instructions).toBeVisible();
});

test("an invited guest finds the page, not the steps to make one", async ({ page, browser }) => {
  const owner = `person-${crypto.randomUUID()}`;
  const guest = `person-${crypto.randomUUID()}`;
  const { client } = await connectMcp(browser, owner, { target });
  const title = `Invited ${crypto.randomUUID()}`;
  const { id } = await publish(client, firstPage, title);
  await client.close();

  await openLibrary(page, guest);
  await addGuest(id, `${guest}@example.com`, "viewer");
  await page.reload();
  await expect(listTab(page, "Home")).toBeVisible();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await expect(page.getByRole("region", { name: "Make a diorama" })).toBeHidden();
});
