import { text } from "node:stream/consumers";

import { deleteDioramaOutputSchema } from "@diorama-server/server/shared/diorama-tools";
import type { Page } from "@playwright/test";

import { appName } from "../../src/app-name.ts";
import { alice, expect, test } from "../../src/fixtures.ts";
import { expectHydrated } from "../../src/hydration.ts";
import { callTool, publish, publishVersion } from "../../src/mcp.ts";
import { clipboardPage, neverLoadedPage, pageWithLink } from "../../src/pages.ts";
import { publishSample } from "../../src/sample-pages.ts";
import { openSignedIn, signIn } from "../../src/sign-in.ts";
import { appUrl, dioramaOrigin, versionOrigin, versionUrl } from "../../src/stack.ts";

const consoleErrors = (page: Page) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};

test("a signed-out visitor signs in and sees the diorama from its own host", async ({
  page,
  mcp,
}) => {
  const errors = consoleErrors(page);
  const diorama = await publish(await mcp(alice), "<h1>Hello</h1>", "Greeting");

  await openSignedIn(page, diorama.url, alice);

  await expect(page).toHaveTitle(`Greeting · ${appName}`);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading", { name: "Hello" })).toBeVisible();
  expect(new URL(page.frames()[1]?.url() ?? "").origin).toBe(versionOrigin(diorama));
  expect(errors).toEqual([]);
});

test("the breadcrumb names the page shown, and the diorama's name leads back to the entry page", async ({
  page,
  mcp,
}) => {
  const diorama = await publishSample(await mcp(alice), "multi-page");
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  const name = breadcrumb.getByRole("link", { name: "Multi-page site" });
  const current = breadcrumb.locator("[aria-current=page]");
  await expect(frame.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(current).toHaveText("Multi-page site");
  await expect(name).toHaveAttribute("aria-current", "page");

  await frame.getByRole("link", { name: "About (tall page)" }).click();
  await expect(frame.getByRole("heading", { name: "About" })).toBeVisible();
  await expect(current).toHaveText("/about.html");

  await frame.getByRole("link", { name: "Home" }).first().click();
  await frame.getByRole("link", { name: "Notes (plain text)" }).click();
  await expect(frame.getByText("Notes for the multi-page site.")).toBeVisible();
  await expect(current).toHaveText("Other page");

  const opened = page.context().waitForEvent("page");
  await name.click({ modifiers: ["ControlOrMeta"] });
  await expect(await opened).toHaveURL(diorama.url);
  await expect(frame.getByText("Notes for the multi-page site.")).toBeVisible();

  await name.click();
  await expect(frame.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(current).toHaveText("Multi-page site");
  expect(new URL(page.url()).search).toBe("");
  await page.evaluate(() => {
    window.history.back();
  });
  await expect(frame.getByText("Notes for the multi-page site.")).toBeVisible();

  await page.goto(`${diorama.url}?path=%2Fnotes.txt`);
  await expect(frame.getByText("Notes for the multi-page site.")).toBeVisible();
  await expect(current).toHaveText("Other page");
});

test("the library and a diorama keep the same header element, which Safari's toolbar tint needs", async ({
  page,
  mcp,
}) => {
  const title = `Kept header ${crypto.randomUUID()}`;
  const diorama = await publish(await mcp(alice), "<h1>Hello</h1>", title);
  await openSignedIn(page, diorama.url, alice);
  const library = page.getByRole("heading", { name: "Library", exact: true });
  await page.getByRole("link", { name: appName }).click();
  await expect(library).toBeVisible();
  const link = page.getByRole("link", { name: title });
  await expectHydrated(link);
  const header = await page.getByRole("banner").elementHandle();
  const isKept = async () => header.evaluate((element) => element.isConnected);

  await link.click();
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Hello" })).toBeVisible();
  expect(await isKept()).toBe(true);

  await page.getByRole("link", { name: appName }).click();
  await expect(library).toBeVisible();
  expect(await isKept()).toBe(true);
});

test("on a narrow screen, markers are shown and hidden from the list", async ({ page, mcp }) => {
  await page.setViewportSize({ width: 400, height: 700 });
  const diorama = await publish(await mcp(alice), "<h1>Home</h1>");
  await openSignedIn(page, diorama.url, alice);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Home" })).toBeVisible();
  const toolbar = page.getByRole("toolbar", { name: "Comments" });
  await expect(toolbar.getByRole("button", { name: "Show markers" })).toBeHidden();
  await toolbar.getByRole("button", { name: /^Comments: / }).click();
  const showMarkers = page.getByRole("checkbox", { name: "Show markers" });
  await expect(showMarkers).toBeChecked();
  await showMarkers.press("Space");
  await expect(showMarkers).not.toBeChecked();
});

test("the shell's URL follows the page, so a reload keeps it, and Back and Forward still step through pages", async ({
  page,
  mcp,
}) => {
  const diorama = await publishSample(await mcp(alice), "multi-page");
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  const heading = frame.getByRole("heading");
  await expect(heading).toHaveText("Home");

  await frame.getByRole("link", { name: "Docs, page 2" }).click();
  await expect(heading).toHaveText("Docs");
  const docsUrl = `${diorama.url}?path=%2Fdocs%2F%3Fpage%3D2`;
  await expect(page).toHaveURL(docsUrl);

  await frame.getByRole("link", { name: "Home (../)" }).click();
  await frame.getByRole("link", { name: "Notes (plain text)" }).click();
  await expect(frame.getByText("Notes for the multi-page site.")).toBeVisible();
  await expect(page).toHaveURL(diorama.url);

  // Only the frame moves, so there's no navigation of the shell for `page.goBack()` to wait for.
  await page.evaluate(() => {
    window.history.back();
  });
  await expect(heading).toHaveText("Home");
  await page.evaluate(() => {
    window.history.back();
  });
  await expect(heading).toHaveText("Docs");
  await expect(page).toHaveURL(docsUrl);
  await page.evaluate(() => {
    window.history.forward();
  });
  await expect(heading).toHaveText("Home");

  await page.evaluate(() => {
    window.history.back();
  });
  await expect(heading).toHaveText("Docs");
  await page.reload();
  await expect(heading).toHaveText("Docs");
  await expect(page).toHaveURL(docsUrl);
});

test("tabs showing different versions each keep showing their own", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const first = await publish(client, pageWithLink("First"));
  await publishVersion(client, first, pageWithLink("Second"));
  await openSignedIn(page, versionUrl(first), alice);
  const second = await page.context().newPage();
  await second.goto(first.url);

  for (const [tab, heading] of [
    [page, "First"],
    [second, "Second"],
    [page, "First"],
  ] as const) {
    const frame = tab.frameLocator("#page");
    // oxlint-disable-next-line no-await-in-loop -- one tab after another
    await frame.getByRole("link", { name: "Again" }).click();
    // oxlint-disable-next-line no-await-in-loop -- one tab after another
    await expect(frame.getByRole("heading")).toHaveText(heading);
  }
});

test("opening the diorama's own host shows its current page alone, after signing in", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publish(client, pageWithLink("First"));
  const direct = `${dioramaOrigin(diorama.id)}/?from=direct`;

  await openSignedIn(page, direct, alice);
  await expect(page.getByRole("heading")).toHaveText("First");
  expect(await page.evaluate(() => window.parent === window)).toBe(true);

  await publishVersion(client, diorama, pageWithLink("Second"));
  await page.getByRole("link", { name: "Again" }).click();
  await expect(page.getByRole("heading")).toHaveText("Second");
  await expect(page).toHaveURL(`${dioramaOrigin(diorama.id)}/?again`);
});

test("after signing out, the open page signs in again and keeps its version", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const first = await publish(client, pageWithLink("First"));
  await publishVersion(client, first, pageWithLink("Second"));
  await openSignedIn(page, versionUrl(first), alice);
  await expect(page.frameLocator("#page").getByRole("heading")).toHaveText("First");

  const signOut = await page.evaluate(
    async () => (await fetch("/auth/logout", { method: "POST" })).status,
  );
  expect(signOut).toBe(200);
  expect((await page.request.get("/api/me")).status()).toBe(401);

  await page.frameLocator("#page").getByRole("link", { name: "Again" }).click();
  await signIn(page, alice);
  await expect(page).toHaveURL(versionUrl(first));
  await expect(page.frameLocator("#page").getByRole("heading")).toHaveText("First");
});

test("a deleted diorama closes in a page that has it open", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const diorama = await publish(client, "<h1>Doomed</h1>");
  await openSignedIn(page, diorama.url, alice);
  await expect(page.frameLocator("#page").getByRole("heading")).toHaveText("Doomed");

  await callTool(client, deleteDioramaOutputSchema, "delete_diorama", {
    diorama_id: diorama.id,
  });
  await expect(page.getByText("This doesn't exist, or you don't have access to it.")).toBeVisible();
  await expect(page.locator("#page")).toBeHidden();
});

test("another user's diorama looks like one that doesn't exist", async ({ page, mcp }) => {
  const diorama = await publish(await mcp(alice), "<h1>Private</h1>");

  await page.goto(diorama.url);
  const notFound = page.waitForResponse(diorama.url);
  await signIn(page, "bob@example.com");

  expect((await notFound).status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
});

test("a browser that drops the page's cookie is told so instead of looping", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(await mcp(alice), "<h1>Unreachable</h1>");
  const origin = versionOrigin(diorama);
  let begun = 0;
  await page.route(`${origin}/_diorama/v1/begin?**`, async (route) => {
    begun += 1;
    await route.continue();
  });
  // As if the browser hadn't kept the grant cookie the bootstrap sets. Playwright doesn't route
  // redirects, and WebKit can't fulfill one, so a script stands in for the redirect.
  await page.route(`${origin}/_diorama/v1/bootstrap?**`, async (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<script>location.replace("/_diorama/v1/start?ancestor=${encodeURIComponent(appUrl.origin)}")</script>`,
    }),
  );

  await openSignedIn(page, diorama.url, alice);

  await expect(
    page.frameLocator("#page").getByText("This browser didn't keep the sign-in for this page."),
  ).toBeVisible();
  expect(begun).toBe(1);
});

test("a page that doesn't show up gets a message, and still shows if it comes late", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(await mcp(alice), "<h1>Late</h1>");
  const answered = Promise.withResolvers<undefined>();
  await page.route(`${versionOrigin(diorama)}/_diorama/v1/begin?**`, async (route) => {
    await answered.promise;
    await route.continue();
  });
  await openSignedIn(page, diorama.url, alice);

  const notLoaded = page.getByText("This page couldn't be loaded.");
  await expect(notLoaded).toBeVisible({ timeout: 20_000 });
  answered.resolve(undefined);
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Late" })).toBeVisible();
  await expect(notLoaded).toBeHidden();
});

test("the runtime opens links from the shell, and offers nothing else of the chat's", async ({
  page,
  mcp,
}) => {
  const diorama = await publishSample(await mcp(alice), "host-actions");
  await page
    .context()
    .route("https://example.com/**", async (route) => route.fulfill({ body: "" }));
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("button", { name: "Open a link" })).toBeEnabled();
  await expect(frame.getByRole("button", { name: "Send a message" })).toBeDisabled();
  await expect(frame.getByRole("button", { name: "Update the model's context" })).toBeDisabled();

  const popup = page.context().waitForEvent("page");
  await frame.getByRole("button", { name: "Open a link" }).click();
  const opened = await popup;
  await expect(frame.getByText("Done.")).toBeVisible();
  expect(opened.url()).toBe("https://example.com/");
  expect(await opened.evaluate(() => window.opener === null)).toBe(true);
});

test("the page shows once it's parsed, before everything it loads has arrived", async ({
  page,
  mcp,
}) => {
  await page.route("**/never.png", () => undefined);
  const diorama = await publish(await mcp(alice), neverLoadedPage);
  await openSignedIn(page, diorama.url, alice);

  await expect(page.locator("#page")).toBeVisible();
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading", { name: "Still loading" })).toBeVisible();
  expect(await frame.locator("html").evaluate(() => document.readyState)).toBe("interactive");
});

test("the page writes to the clipboard from the shell", async ({ page, mcp, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium lets tests read the clipboard");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const diorama = await publish(await mcp(alice), clipboardPage);
  await openSignedIn(page, diorama.url, alice);

  const frame = page.frameLocator("#page");
  await frame.getByRole("button", { name: "Copy" }).click();
  await expect(frame.locator("#copied")).toHaveText("copied");
  expect(await page.evaluate(async () => navigator.clipboard.readText())).toBe("from the page");
});

test("the page saves files from its own host", async ({ page, mcp }) => {
  const diorama = await publishSample(await mcp(alice), "file-download");
  await openSignedIn(page, diorama.url, alice);

  const frame = page.frameLocator("#page");
  const downloading = page.waitForEvent("download");
  await frame.getByRole("button", { name: "Save text" }).click();
  const download = await downloading;
  await expect(frame.getByText("PASS started")).toBeVisible();
  expect(download.suggestedFilename()).toBe("hello.txt");
  expect(download.url()).toMatch(new RegExp(`^blob:${RegExp.escape(versionOrigin(diorama))}/`));
  expect(await text(await download.createReadStream())).toBe("Hello from a diorama.\n");
});
