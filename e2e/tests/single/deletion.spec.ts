import {
  deleteDioramaOutputSchema,
  restoreDioramaOutputSchema,
} from "@diorama-server/server/shared/diorama-tools";
import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { appName } from "../../src/app-name.ts";
import { alice, bob, expect, test } from "../../src/fixtures.ts";
import { callTool, publish } from "../../src/mcp.ts";
import { chooseFromFilterMenu, chooseFromMenu } from "../../src/menus.ts";
import { pageWithLink } from "../../src/pages.ts";
import { openSignedIn, signIn } from "../../src/sign-in.ts";
import { appUrl, dioramaOrigin, deletedUrl, homeUrl } from "../../src/stack.ts";
import { expectToIgnoreFastClicks } from "../../src/stolen-clicks.ts";

const deleteOverMcp = async (client: Client, dioramaId: string) =>
  callTool(client, deleteDioramaOutputSchema, "delete_diorama", { diorama_id: dioramaId });

const deletedRow = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ has: page.getByText(title, { exact: true }) });

test("deleting from a card on the index removes it at once, and Undo brings it back", async ({
  page,
  mcp,
}) => {
  const title = `Index delete ${crypto.randomUUID()}`;
  await publish(await mcp(alice), "<h1>Doomed</h1>", title);
  await page.goto(appUrl.href);
  await signIn(page, alice);
  await expect(page.getByRole("link", { name: title })).toBeVisible();

  await chooseFromMenu(page, title, "Delete");
  await expect(page.getByRole("link", { name: title })).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
});

test("a deleted diorama stops opening at once, shows its owner a way back, and works once restored", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `Shell delete ${crypto.randomUUID()}`;
  const diorama = await publish(client, pageWithLink("Doomed"), title);
  const direct = `${dioramaOrigin(diorama.id)}/`;
  await openSignedIn(page, direct, alice);
  await expect(page.getByRole("heading", { name: "Doomed" })).toBeVisible();

  await page.goto(diorama.url);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Doomed" })).toBeVisible();
  await chooseFromMenu(page, title, "Delete");
  await expect(page).toHaveURL(homeUrl);
  await expect(page.getByRole("link", { name: title })).toBeHidden();

  await page.goto(direct);
  await expect(page.getByRole("heading", { name: "Doomed" })).toBeHidden();

  await page.goto(diorama.url);
  await expect(page.getByText(`“${title}” is deleted`)).toContainText("it’s deleted permanently");
  const restore = page.getByRole("button", { name: "Restore" });
  await expectToIgnoreFastClicks(restore);
  await restore.click();
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Doomed" })).toBeVisible();
  await page.goto(direct);
  await expect(page.getByRole("heading", { name: "Doomed" })).toBeVisible();
});

test("the deleted page restores dioramas, or deletes them permanently, for their owner alone", async ({
  page,
  browser,
  mcp,
}) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const restored = await publish(client, "<h1>Restored</h1>", `Restored ${marker}`);
  const purged = await publish(client, "<h1>Purged</h1>", `Purged ${marker}`);
  await deleteOverMcp(client, restored.id);
  await deleteOverMcp(client, purged.id);

  const bobContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const bobPage = await bobContext.newPage();
  await openSignedIn(bobPage, deletedUrl, bob);
  await expect(bobPage.getByText(`Purged ${marker}`)).toBeHidden();
  const bobPurge = await bobPage.evaluate(
    async (id) => (await fetch(`/api/deleted-dioramas/${id}`, { method: "DELETE" })).status,
    purged.id,
  );
  expect(bobPurge).toBe(404);
  await bobContext.close();

  await page.goto(appUrl.href);
  await signIn(page, alice);
  await chooseFromFilterMenu(page, "Deleted");
  await expect(page).toHaveURL(deletedUrl);

  await deletedRow(page, `Restored ${marker}`)
    .getByRole("button", { name: /^Restore/ })
    .click();
  await expect(deletedRow(page, `Restored ${marker}`)).toBeHidden();
  await expect(page.getByText(`Restored “Restored ${marker}”.`)).toBeVisible();

  await expect(page.getByRole("main")).toContainText("deleted permanently 30 days after");
  await deletedRow(page, `Purged ${marker}`)
    .getByRole("button", { name: /permanently/ })
    .click();
  const dialog = page.getByRole("alertdialog", { name: `Delete “Purged ${marker}” permanently?` });
  const confirm = dialog.getByRole("button", { name: "Delete permanently" });
  await expectToIgnoreFastClicks(confirm);
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(deletedRow(page, `Purged ${marker}`)).toBeHidden();

  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: appName })
    .click();
  await expect(page).toHaveURL(homeUrl);
  await expect(page.getByRole("link", { name: `Restored ${marker}` })).toBeVisible();
});

test("the open deleted page follows what is deleted and restored elsewhere", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `Elsewhere ${crypto.randomUUID()}`;
  const diorama = await publish(client, "<h1>Elsewhere</h1>", title);
  await openSignedIn(page, deletedUrl, alice);
  await expect(page.getByRole("heading", { name: "Deleted" })).toBeVisible();
  await expect(deletedRow(page, title)).toBeHidden();

  await deleteOverMcp(client, diorama.id);
  await expect(deletedRow(page, title)).toBeVisible();
  await callTool(client, restoreDioramaOutputSchema, "restore_diorama", {
    diorama_id: diorama.id,
  });
  await expect(deletedRow(page, title)).toBeHidden();
});
