import { publishedSchema } from "@diorama-server/server/shared/diorama-tools";

import { alice, expect, test } from "../../src/fixtures.ts";
import { callTool, publish, publishVersion } from "../../src/mcp.ts";
import { hashPage } from "../../src/pages.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { appUrl, versionUrl } from "../../src/stack.ts";

test("a link's hash reaches the page through sign-in, and the URL follows the page's", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(await mcp(alice), hashPage);
  await openSignedIn(page, `${diorama.url}#emea`, alice);
  const frame = page.frameLocator("#page");
  await expect(frame.getByText("Loaded at #emea, now at #emea")).toBeVisible();

  await frame.getByRole("link", { name: "Costs" }).click();
  await expect(page).toHaveURL(`${diorama.url}#costs`);
  await page.reload();
  await expect(frame.getByText("Loaded at #costs, now at #costs")).toBeVisible();
});

test("a link's hash is kept for people who sign in before the app's scripts load", async ({
  page,
}) => {
  await page.route("**/*.js", async (route) => route.abort());
  await page.goto(new URL("/auth/sign-in?return_to=/account#part", appUrl).href);

  const link = page.getByRole("link", { name: /^Continue with / });
  await expect(link).toHaveAttribute("href", /return_to=%2Faccount%23part/);
});

test("changing the URL's hash moves the page without loading it again", async ({ page, mcp }) => {
  const diorama = await publish(await mcp(alice), hashPage);
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  await expect(frame.getByText("Loaded at no hash, now at no hash")).toBeVisible();

  await page.evaluate(() => {
    window.location.hash = "#emea";
  });
  await expect(frame.getByText("Loaded at no hash, now at #emea")).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "";
  });
  await expect(frame.getByText("Loaded at no hash, now at no hash")).toBeVisible();
});

test("a new version keeps the page's hash", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const diorama = await publish(client, hashPage);
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  await frame.getByRole("link", { name: "Costs" }).click();
  await expect(page).toHaveURL(`${diorama.url}#costs`);

  await publishVersion(client, diorama, `${hashPage}<p>Newer</p>`);
  await expect(frame.getByText("Newer")).toBeVisible();
  await expect(frame.getByText("Loaded at #costs, now at #costs")).toBeVisible();
  await expect(page).toHaveURL(`${diorama.url}#costs`);
});

test("a new version keeps the hash of a subpage opened after moving to the latest version", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const publishAbout = async (base: Awaited<ReturnType<typeof publish>>, content: string) =>
    (
      await callTool(client, publishedSchema, "edit_diorama", {
        diorama_id: base.id,
        base_version_id: base.current_version.id,
        files: [{ path: "about.html", content }],
      })
    ).diorama;
  const first = await publish(client, `<h1>Home</h1><a href="about.html">About</a>`);
  await openSignedIn(page, versionUrl(first), alice);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading", { name: "Home" })).toBeVisible();
  const second = await publishAbout(first, hashPage);
  await page.getByRole("button", { name: "Show latest" }).click();
  await expect(page).toHaveURL(first.url);

  await frame.getByRole("link", { name: "About" }).click();
  await frame.getByRole("link", { name: "Costs" }).click();
  await expect(page).toHaveURL(/about\.html#costs$/);
  const url = page.url();
  await publishAbout(second, `${hashPage}<p>Newer</p>`);
  await expect(frame.getByText("Newer")).toBeVisible();
  await expect(frame.getByText("Loaded at #costs, now at #costs")).toBeVisible();
  await expect(page).toHaveURL(url);
});

test("a page can't open the share dialog, and closing it puts the page's hash back", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(await mcp(alice), hashPage, "Hashes");
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  const dialog = page.getByRole("dialog");
  await frame.getByRole("link", { name: "Page's own share" }).click();
  await expect(page).toHaveURL(`${diorama.url}#share`);
  await expect(dialog).toBeHidden();
  await frame.getByRole("link", { name: "App's share" }).click();
  await expect(frame.getByText("now at #_diorama/share")).toBeVisible();
  await expect(page).toHaveURL(diorama.url);
  await expect(dialog).toBeHidden();
  await frame.getByRole("link", { name: "Costs" }).click();
  await expect(page).toHaveURL(`${diorama.url}#costs`);
  await expect(dialog).toBeHidden();

  await page.evaluate(() => {
    window.location.hash = "#_diorama/share";
  });
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(`${diorama.url}#costs`);
  await expect(frame.getByText("now at #costs")).toBeVisible();
});

test("a page can't open the share dialog with a hash that only becomes the share link in a URL", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(await mcp(alice), hashPage);
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  const dialog = page.getByRole("dialog");
  await expect(frame.getByText("Loaded at no hash")).toBeVisible();
  // URL parsers drop the tab.
  await frame.locator("body").evaluate(() => {
    for (const message of [
      { method: "diorama/page/hash", params: { hash: "#_diorama/sh\tare" } },
      { method: "diorama/page/ready", params: { path: "/forged.html", hash: "" } },
    ]) {
      window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
    }
  });
  await expect(page).toHaveURL(`${diorama.url}?path=%2Fforged.html`);
  await expect(dialog).toBeHidden();
});
