import { text } from "node:stream/consumers";

import {
  archivedStateSchema,
  readDioramaFileOutputSchema,
} from "@diorama-server/server/shared/diorama-tools";
import { downloadPath } from "@diorama-server/server/shared/downloads";
import type { Client } from "@modelcontextprotocol/client";
import type { FrameLocator, Locator, Page } from "@playwright/test";

import { appName } from "../../src/app-name.ts";
import { alice, expect, test } from "../../src/fixtures.ts";
import { showInHost } from "../../src/host.ts";
import { callTool, publish, publishVersion } from "../../src/mcp.ts";
import { chooseFromMenu, type Scope, showStatus } from "../../src/menus.ts";
import { expectTextInReplacedFrame } from "../../src/replaced-frame.ts";
import { signIn } from "../../src/sign-in.ts";
import { appUrl, orgSlug, versionUrl } from "../../src/stack.ts";

const deleteFromMenu = async (scope: Scope, title: string) => {
  await chooseFromMenu(scope, title, "Delete…");
  const dialog = scope.getByRole("alertdialog", { name: `Delete “${title}”?` });
  await expect(dialog).toBeVisible();
  return dialog;
};

const editFromMenu = async (
  scope: Scope,
  title: string,
  details: { title: string; description: string },
) => {
  await chooseFromMenu(scope, title, "Edit details…");
  const dialog = scope.getByRole("dialog", { name: "Edit details" });
  await expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue(title);
  await dialog.getByRole("textbox", { name: "Description" }).fill(details.description);
  await dialog.getByRole("textbox", { name: "Title" }).fill(details.title);
  await dialog.getByRole("textbox", { name: "Title" }).press("Enter");
  await expect(dialog).toBeHidden();
};

/** Card links' names also hold the version line, so cards are told apart by their menus. */
const card = (scope: Scope | Locator, title: string) =>
  scope
    .getByRole("button", { name: `Actions for ${title}`, exact: true })
    .locator("xpath=ancestor::li[1]");

const pinFromMenu = async (
  scope: Scope,
  title: string,
  name: "Pin" | "Unpin",
  within: Scope | Locator = scope,
) => {
  await chooseFromMenu(scope, title, name, within);
  await expect(scope.getByRole("menu")).toBeHidden();
};

const duplicateFromMenu = async (scope: Scope, title: string) => {
  await chooseFromMenu(scope, title, "Duplicate…");
  const dialog = scope.getByRole("dialog", { name: "Duplicate" });
  await expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue(`${title} (copy)`);
  await dialog.getByRole("button", { name: "Duplicate" }).click();
  await expect(dialog).toBeHidden();
  return `${title} (copy)`;
};

const downloadFromMenu = async (page: Page, title: string, within: Scope | Locator = page) => {
  const downloading = page.waitForEvent("download");
  await chooseFromMenu(page, title, "Download", within);
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`${title}.tar`);
  return text(await download.createReadStream());
};

const pickVersion = async (scope: FrameLocator, title: string, version: RegExp) => {
  await chooseFromMenu(scope, title, "Version");
  await scope.getByRole("menuitemradio", { name: version }).click();
  await expect(scope.getByRole("menu")).toHaveCount(0);
};

const openFromHistory = async (page: Page, title: string, version: RegExp) => {
  await chooseFromMenu(page, title, "Version history…");
  const dialog = page.getByRole("dialog", { name: "Version history" });
  await dialog.getByRole("button", { name: version }).click();
  await expect(dialog).toBeHidden();
};

const indexHtml = async (client: Client, dioramaId: string) =>
  (
    await callTool(client, readDioramaFileOutputSchema, "read_diorama_file", {
      diorama_id: dioramaId,
    })
  ).text;

test("in a chat, deleting from a card or an open diorama goes back to the list without it", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const fromCard = `Card ${marker}`;
  const fromBar = `Bar ${marker}`;
  const kept = `Kept ${marker}`;
  await publish(client, "<h1>Card</h1>", fromCard);
  await publish(client, "<h1>Bar</h1>", fromBar);
  await publish(client, "<h1>Kept</h1>", kept);

  const { view, diorama } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: marker },
  });

  await (await deleteFromMenu(view, fromCard)).getByRole("button", { name: "Delete" }).click();
  await expect(view.getByRole("link", { name: fromCard })).toBeHidden();
  await expect(view.getByRole("link", { name: kept })).toBeVisible();

  await view.getByRole("link", { name: fromBar }).click();
  await expect(diorama.getByRole("heading", { name: "Bar" })).toBeVisible();
  await (await deleteFromMenu(view, fromBar)).getByRole("button", { name: "Delete" }).click();
  await expect(view.getByRole("link", { name: kept })).toBeVisible();
  await expect(view.getByRole("link", { name: fromBar })).toBeHidden();
  await expect(view.locator("#stage")).toBeHidden();
});

test("editing from the shell's menu publishes a page with the new title and description", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const title = `Shell edit ${marker}`;
  const renamed = `Renamed & <kept> ${marker}`;
  const diorama = await publish(client, "<h1>Edited</h1>", title);
  await page.goto(diorama.url);
  await signIn(page, alice);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Edited" })).toBeVisible();

  await editFromMenu(page, title, { title: renamed, description: "Says what it is" });
  await expect(page.getByRole("button", { name: `Actions for ${renamed}` })).toBeVisible();
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Edited" })).toBeVisible();
  const html = await indexHtml(client, diorama.id);
  expect(html).toContain("<title>Renamed &amp; &lt;kept> ");
  expect(html).toContain('<meta name="description" content="Says what it is">');
  expect(html).toContain("<h1>Edited</h1>");
});

test("editing and duplicating from a card on the index show the new details and the copy", async ({
  page,
  mcp,
}) => {
  const marker = crypto.randomUUID();
  const title = `Index edit ${marker}`;
  const renamed = `Index renamed ${marker}`;
  await publish(await mcp(alice), "<h1>Edited</h1>", title);
  await page.goto(appUrl.href);
  await signIn(page, alice);
  await expect(page.getByRole("link", { name: title })).toBeVisible();

  await editFromMenu(page, title, { title: renamed, description: `About ${marker}` });
  await expect(page.getByRole("link", { name: renamed })).toContainText(`About ${marker}`);
  await expect(card(page, title)).toBeHidden();

  const copy = await duplicateFromMenu(page, renamed);
  await expect(page.getByRole("link", { name: copy })).toBeVisible();
  await expect(card(page, renamed)).toBeVisible();
});

test("in a chat, editing from a card or an open diorama shows the new version", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const title = `View edit ${marker}`;
  const fromCard = `From card ${marker}`;
  const fromBar = `From bar ${marker}`;
  await publish(client, "<h1>Edited</h1>", title);

  const { view, diorama } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: marker },
  });
  await editFromMenu(view, title, { title: fromCard, description: "" });
  await expect(view.getByRole("link", { name: fromCard })).toBeVisible();

  await view.getByRole("link", { name: fromCard }).click();
  await expect(diorama.getByRole("heading", { name: "Edited" })).toBeVisible();
  await editFromMenu(view, fromCard, { title: fromBar, description: "From the bar" });
  await expect(view.getByRole("button", { name: `Actions for ${fromBar}` })).toBeVisible();
  await expect(diorama.getByRole("heading", { name: "Edited" })).toBeVisible();

  await view.getByRole("navigation", { name: "Breadcrumb" }).getByText(appName).click();
  await expect(view.getByRole("link", { name: fromBar })).toContainText("From the bar");
});

test("duplicating from the shell opens a copy of the version shown", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const title = `Shell duplicate ${crypto.randomUUID()}`;
  const diorama = await publish(client, "<h1>Copied</h1>", title);
  await page.goto(diorama.url);
  await signIn(page, alice);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Copied" })).toBeVisible();

  const copy = await duplicateFromMenu(page, title);
  await expect(page.getByRole("button", { name: `Actions for ${copy}` })).toBeVisible();
  await expect(page).not.toHaveURL(diorama.url);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Copied" })).toBeVisible();
  const copyId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  expect(await indexHtml(client, copyId)).toContain("<h1>Copied</h1>");
  expect(await indexHtml(client, diorama.id)).toContain(`<title>${title}</title>`);
});

test("in a chat whose host can't open links, a card's menu duplicates but doesn't download, and an open diorama's shows the copy", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const title = `View duplicate ${marker}`;
  await publish(client, "<h1>Copied</h1>", title);

  const { view, diorama } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: marker },
  });
  await view.getByRole("button", { name: `Actions for ${title}` }).click();
  await expect(view.getByRole("menuitem", { name: "Duplicate…" })).toBeVisible();
  await expect(view.getByRole("menuitem", { name: "Download" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const fromCard = await duplicateFromMenu(view, title);
  await expect(view.getByRole("link", { name: fromCard })).toBeVisible();
  await expect(card(view, title)).toBeVisible();

  await card(view, title).getByRole("link").click();
  await expect(diorama.getByRole("heading", { name: "Copied" })).toBeVisible();
  const fromBar = await duplicateFromMenu(view, title);
  await expect(view.getByRole("button", { name: `Actions for ${fromBar}` })).toBeVisible();
  await expect(diorama.getByRole("heading", { name: "Copied" })).toBeVisible();
});

test("the agent hears what the person opens, edits and duplicates from a chat's list, and when they go back", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `Opened ${crypto.randomUUID()}`;
  const { id } = await publish(client, "<h1>Entry page</h1>", title);
  const { view, diorama, events } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: title },
    capabilities: { updateModelContext: { text: {} } },
  });
  const lastContext = () =>
    JSON.stringify(events.findLast(({ type }) => type === "update-model-context"));

  await view.getByRole("link", { name: title }).click();
  await expect
    .poll(lastContext)
    .toContain(`The person opened version 1 of “${title}” (${id}), the latest.`);
  await expect(diorama.getByRole("heading", { name: "Entry page" })).toBeVisible();

  const edited = `${title} edited`;
  await editFromMenu(view, title, { title: edited, description: "" });
  await expect
    .poll(lastContext)
    .toContain(`in the view, publishing version 2 of “${edited}” (${id}), the latest.`);
  await expect(diorama.getByRole("heading", { name: "Entry page" })).toBeVisible();

  const copy = await duplicateFromMenu(view, edited);
  await expect.poll(lastContext).toContain(`The person opened version 1 of “${copy}”`);
  expect(lastContext()).not.toContain(id);

  await view.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button").first().click();
  await expect.poll(lastContext).toContain("Listed, most recently updated first:");
  await expect.poll(lastContext).toContain(`“${copy}”`);
  expect(lastContext()).toContain(`“${edited}” (${id})`);
});

test("pinning from a card on the index shows it in the Pinned section, until unpinned", async ({
  page,
  mcp,
}) => {
  const title = `Index pin ${crypto.randomUUID()}`;
  await publish(await mcp(alice), "<h1>Pinned</h1>", title);
  await page.goto(appUrl.href);
  await signIn(page, alice);
  const pinned = page.getByRole("region", { name: "Pinned" });
  await expect(card(page, title)).toBeVisible();

  await pinFromMenu(page, title, "Pin");
  await expect(card(pinned, title)).toBeVisible();

  await pinFromMenu(page, title, "Unpin", pinned);
  await expect(card(pinned, title)).toBeHidden();
  await expect(card(page, title)).toBeVisible();
});

test("the shell's menu pins and unpins the diorama shown", async ({ page, mcp }) => {
  const title = `Shell pin ${crypto.randomUUID()}`;
  const diorama = await publish(await mcp(alice), "<h1>Pinned</h1>", title);
  await page.goto(diorama.url);
  await signIn(page, alice);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Pinned" })).toBeVisible();

  await pinFromMenu(page, title, "Pin");
  await page.goto(appUrl.href);
  await expect(card(page.getByRole("region", { name: "Pinned" }), title)).toBeVisible();

  await page.goto(diorama.url);
  await pinFromMenu(page, title, "Unpin");
  await page.goto(appUrl.href);
  await expect(card(page, title)).toBeVisible();
  await expect(card(page.getByRole("region", { name: "Pinned" }), title)).toBeHidden();
});

test("what is typed into a page survives pinning and archiving it from the shell", async ({
  page,
  mcp,
}) => {
  const title = `Shell draft ${crypto.randomUUID()}`;
  const diorama = await publish(await mcp(alice), '<h1>Form</h1><input aria-label="Draft">', title);
  await page.goto(diorama.url);
  await signIn(page, alice);
  const draft = page.frameLocator("#page").getByRole("textbox", { name: "Draft" });
  await draft.fill("unsaved");

  await pinFromMenu(page, title, "Pin");
  await pinFromMenu(page, title, "Unpin");
  await chooseFromMenu(page, title, "Archive");
  await expect(page.getByRole("menu")).toBeHidden();
  await chooseFromMenu(page, title, "Unarchive");
  await expect(page.getByText("Archived", { exact: true })).toBeHidden();
  await expect(draft).toHaveValue("unsaved");
});

test("in a chat, a pinned diorama shows above the list, and unpins from its own menu", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `View pin ${crypto.randomUUID()}`;
  await publish(client, "<h1>Pinned</h1>", title);

  const { view, diorama } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: {},
    // Without other tests' dioramas taking its place on the first page.
    hostContext: { displayMode: "fullscreen" },
  });
  const pinned = view.getByRole("region", { name: "Pinned" });
  await pinFromMenu(view, title, "Pin");
  await expect(card(pinned, title)).toBeVisible();

  await card(pinned, title).getByRole("link").click();
  await expect(diorama.getByRole("heading", { name: "Pinned" })).toBeVisible();
  await pinFromMenu(view, title, "Unpin");
  await view.getByRole("navigation", { name: "Breadcrumb" }).getByText(appName).click();
  await expect(card(view, title)).toBeVisible();
  await expect(card(pinned, title)).toBeHidden();
});

test("archiving from a card on the index hides it until undone, unarchived or published to", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `Index archive ${crypto.randomUUID()}`;
  const diorama = await publish(client, "<h1>Archived</h1>", title);
  await page.goto(appUrl.href);
  await signIn(page, alice);

  await chooseFromMenu(page, title, "Archive");
  await expect(card(page, title)).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card(page, title)).toBeVisible();

  await chooseFromMenu(page, title, "Archive");
  await expect(card(page, title)).toBeHidden();
  await showStatus(page, "Archived");
  await expect(page).toHaveURL(/[?&]archived=true/);
  await expect(card(page, title)).toBeVisible();
  await chooseFromMenu(page, title, "Unarchive");
  await expect(card(page, title)).toBeHidden();
  await showStatus(page, "Active");
  await expect(card(page, title)).toBeVisible();

  await callTool(client, archivedStateSchema, "archive_diorama", { diorama_id: diorama.id });
  await page.reload();
  await expect(card(page, title)).toBeHidden();
  await publishVersion(client, diorama, `<title>${title}</title><h1>Back</h1>`);
  await page.reload();
  await expect(card(page, title)).toBeVisible();
});

test("an archived diorama still opens in the shell, which says so and unarchives it", async ({
  page,
  mcp,
}) => {
  const title = `Shell archive ${crypto.randomUUID()}`;
  const diorama = await publish(await mcp(alice), "<h1>Archived</h1>", title);
  await page.goto(diorama.url);
  await signIn(page, alice);
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" }).locator("..");

  await chooseFromMenu(page, title, "Archive");
  await expect(breadcrumb.getByText("Archived", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Archived" })).toBeVisible();
  await expect(breadcrumb.getByText("Archived", { exact: true })).toBeVisible();

  await chooseFromMenu(page, title, "Unarchive");
  await expect(breadcrumb.getByText("Archived", { exact: true })).toBeHidden();
});

test("in a chat, archiving leaves the list, and the archived list opens and unarchives it", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `View archive ${crypto.randomUUID()}`;
  await publish(client, "<h1>Archived</h1>", title);

  const { view, diorama } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: title },
  });
  await chooseFromMenu(view, title, "Archive");
  await expect(card(view, title)).toBeHidden();

  await showStatus(view, "Archived");
  await card(view, title).getByRole("link").click();
  await expect(diorama.getByRole("heading", { name: "Archived" })).toBeVisible();
  const breadcrumb = view.getByRole("navigation", { name: "Breadcrumb" }).locator("..");
  await expect(breadcrumb.getByText("Archived", { exact: true })).toBeVisible();
  await chooseFromMenu(view, title, "Unarchive");
  await expect(breadcrumb.getByText("Archived", { exact: true })).toBeHidden();

  await view.getByRole("navigation", { name: "Breadcrumb" }).getByText(appName).click();
  await expect(card(view, title)).toBeHidden();
  await showStatus(view, "Active");
  await expect(card(view, title)).toBeVisible();
});

test("the shell's menu downloads the version shown as a tar archive", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const title = `Shell download ${crypto.randomUUID()}`;
  const diorama = await publish(client, "<h1>First</h1>", title);
  await publishVersion(client, diorama, `<title>${title}</title><h1>Second</h1>`);
  await page.goto(versionUrl(diorama));
  await signIn(page, alice);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "First" })).toBeVisible();

  const archive = await downloadFromMenu(page, title);
  expect(archive).toContain("index.html");
  expect(archive).toContain("<h1>First</h1>");
});

test("the shell's menu downloads the current version once it's shown", async ({ page, mcp }) => {
  const title = `Shell current download ${crypto.randomUUID()}`;
  const diorama = await publish(await mcp(alice), "<h1>Current</h1>", title);
  await page.goto(diorama.url);
  await signIn(page, alice);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Current" })).toBeVisible();

  expect(await downloadFromMenu(page, title)).toContain("<h1>Current</h1>");
});

test("a card on the index downloads the current version", async ({ page, mcp }) => {
  const title = `Index download ${crypto.randomUUID()}`;
  await publish(await mcp(alice), "<h1>Downloaded</h1>", title);
  await page.goto(appUrl.href);
  await signIn(page, alice);

  expect(await downloadFromMenu(page, title, card(page, title))).toContain("<h1>Downloaded</h1>");
});

test("in a chat, downloading opens the archive's link in the browser, where the host allows", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const title = `View download ${marker}`;
  const diorama = await publish(client, "<h1>Downloaded</h1>", title);
  const archiveUrl = new URL(downloadPath(orgSlug, diorama.id, diorama.current_version.id), appUrl)
    .href;

  const {
    view,
    diorama: frame,
    events,
  } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: marker },
    capabilities: { openLinks: {} },
  });
  await chooseFromMenu(view, title, "Download");
  await card(view, title).getByRole("link").click();
  await expect(frame.getByRole("heading", { name: "Downloaded" })).toBeVisible();
  await chooseFromMenu(view, title, "Download");
  await expect
    .poll(() => events.filter(({ type }) => type === "open-link"))
    .toEqual([
      { type: "open-link", params: { url: archiveUrl } },
      { type: "open-link", params: { url: archiveUrl } },
    ]);
});

test("the shell's version history moves between versions, and says when one isn't the latest", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `Shell versions ${crypto.randomUUID()}`;
  const first = await publish(client, "<h1>First</h1>", title);
  await publishVersion(client, first, `<title>${title}</title><h1>Second</h1>`);
  const heading = page.frameLocator("#page").getByRole("heading");
  const notLatest = page.getByRole("button", { name: "Not the latest version" });

  await page.goto(versionUrl(first));
  await signIn(page, alice);
  await expect(heading).toHaveText("First");
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  const editDetails = page.getByRole("menuitem", { name: "Edit details…" });
  await expect(editDetails).toBeDisabled();
  await expect(editDetails).toHaveAccessibleDescription("Only on the latest version");
  await page.keyboard.press("Escape");
  await notLatest.click();
  await page
    .getByRole("dialog", { name: "Version history" })
    .getByRole("button", { name: /^Version 2 Latest/ })
    .click();
  await expect(page).toHaveURL(first.url);
  await expect(heading).toHaveText("Second");
  await expect(notLatest).toBeHidden();
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await expect(page.getByRole("menuitem", { name: "Edit details…" })).toBeEnabled();
  await page.keyboard.press("Escape");

  await openFromHistory(page, title, /^Version 1\b/);
  await expect(page).toHaveURL(versionUrl(first));
  await expect(heading).toHaveText("First");
});

test("in a chat, a view opened before a newer version moves to it from its menu", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `View versions ${crypto.randomUUID()}`;
  const first = await publish(client, "<h1>First</h1>", title);
  const args = { diorama_id: first.id };
  const openedEarlier = await client.callTool({ name: "open_diorama", arguments: args });
  await publishVersion(client, first, `<title>${title}</title><h1>Second</h1>`);

  const { view, diorama, events } = await showInHost(page, client, {
    toolName: "open_diorama",
    args,
    toolResult: openedEarlier,
    capabilities: { updateModelContext: { text: {} } },
  });
  const lastContext = () =>
    JSON.stringify(events.findLast(({ type }) => type === "update-model-context"));
  const notLatest = view.getByRole("button", { name: "Not the latest version" });
  await expect(diorama.getByRole("heading")).toHaveText("First");
  await expect(notLatest).toBeVisible();
  await expect
    .poll(lastContext)
    .toContain(
      `The view shows version 1 of “${title}” (${first.id}), an older one: the latest is version 2.`,
    );
  await view.getByRole("button", { name: `Actions for ${title}` }).click();
  await expect(view.getByRole("menuitem", { name: "Edit details…" })).toBeDisabled();
  await page.keyboard.press("Escape");

  await pickVersion(view, title, /^Version 2 · latest/);
  await expectTextInReplacedFrame(diorama.getByRole("heading"), "Second");
  await expect(notLatest).toBeHidden();
  await expect
    .poll(lastContext)
    .toContain(
      `The person switched the view to version 2 of “${title}” (${first.id}), the latest.`,
    );

  await view.getByRole("button", { name: `Actions for ${title}` }).click();
  await view.getByRole("menuitem", { name: "Version", exact: true }).click();
  await expect(view.getByRole("menuitemradio", { name: /^Version 2 · latest/ })).toBeChecked();
});

test("in a chat, opening in the browser keeps the version the view shows", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `View open ${crypto.randomUUID()}`;
  const first = await publish(client, "<h1>First</h1>", title);
  const args = { diorama_id: first.id };
  const openedEarlier = await client.callTool({ name: "open_diorama", arguments: args });
  await publishVersion(client, first, `<title>${title}</title><h1>Second</h1>`);

  const { view, diorama, events } = await showInHost(page, client, {
    toolName: "open_diorama",
    args,
    toolResult: openedEarlier,
    capabilities: { openLinks: {} },
  });
  const openInBrowser = view.getByRole("button", { name: "Open in the browser" });
  await expect(diorama.getByRole("heading")).toHaveText("First");
  await openInBrowser.click();
  await pickVersion(view, title, /^Version 2 · latest/);
  await expectTextInReplacedFrame(diorama.getByRole("heading"), "Second");
  await openInBrowser.click();
  await expect
    .poll(() => events.filter(({ type }) => type === "open-link"))
    .toEqual([
      { type: "open-link", params: { url: versionUrl(first) } },
      { type: "open-link", params: { url: first.url } },
    ]);
});

test("the shell copies the address of the version it shows, from its top bar or menu", async ({
  page,
  mcp,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const client = await mcp(alice);
  const title = `Shell copy ${crypto.randomUUID()}`;
  const first = await publish(client, "<h1>First</h1>", title);
  await publishVersion(client, first, `<title>${title}</title><h1>Second</h1>`);
  const heading = page.frameLocator("#page").getByRole("heading");
  const toast = (name: string) =>
    page.getByRole("region", { name: "Notifications" }).getByText(name, { exact: true }).first();
  const readClipboard = async () => page.evaluate(async () => navigator.clipboard.readText());
  const copied = async (copy: () => Promise<void>) => {
    await page.evaluate(async () => navigator.clipboard.writeText(""));
    await copy();
    await expect(toast("Link copied")).toBeVisible();
    return readClipboard();
  };
  const fromTopBar = async () => page.getByRole("button", { name: "Copy link" }).click();
  const fromMenu = async () => chooseFromMenu(page, title, "Copy link");

  await page.goto(versionUrl(first));
  await signIn(page, alice);
  await expect(heading).toHaveText("First");
  expect(await copied(fromTopBar)).toBe(versionUrl(first));
  expect(await copied(fromMenu)).toBe(versionUrl(first));
  await expect(page.getByRole("menu")).toBeHidden();

  await openFromHistory(page, title, /^Version 2 Latest/);
  await expect(heading).toHaveText("Second");
  expect(await copied(fromTopBar)).toBe(first.url);
  expect(await copied(fromMenu)).toBe(first.url);

  // A clipboard the browser refuses to write.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () =>
      Promise.reject(new DOMException("Denied", "NotAllowedError"));
  });
  await fromMenu();
  await expect(toast("Couldn't copy the link")).toBeVisible();
});
