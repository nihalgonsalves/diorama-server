import type { BrowserContext, FrameLocator, Page } from "@playwright/test";

import { alice, expect, test } from "../../src/fixtures.ts";
import { showInHost } from "../../src/host.ts";
import { publish, publishVersion } from "../../src/mcp.ts";
import { chooseFromMenu } from "../../src/menus.ts";
import { openSignedIn, signIn } from "../../src/sign-in.ts";
import { appUrl, dioramaOrigin, homeUrl } from "../../src/stack.ts";

const dataPage = `<!doctype html>
<h1></h1>
<input aria-label="Draft">
<button id="read">Read</button>
<button id="write">Write</button>
<output></output>
<script type="module">
  document.querySelector("h1").textContent = "At " + location.pathname + location.search;
  const db = await diorama.use("data");
  const say = (text) => { document.querySelector("output").textContent = text; };
  const run = (action) => () => action().then(() => say("Worked"), (error) => say(error.code));
  const note = () => db.collection("notes").doc();
  document.querySelector("#read").onclick = run(() => note().get());
  document.querySelector("#write").onclick = run(() => note().set({}, { ifVersion: null }));
  say("Ready");
</script>`;

const endPageAccess = async (context: BrowserContext) => {
  const cookies = await context.cookies();
  const pageCookies = cookies.filter(({ name }) => name === "__Host-diorama-grant");
  expect(pageCookies).not.toHaveLength(0);
  await context.clearCookies({ name: "__Host-diorama-grant" });
};

const click = async (scope: Page | FrameLocator, name: string) =>
  scope.getByRole("button", { name, exact: true }).click();

const reloadNotice = "Reload to keep using this page";

test("a diorama on its own host asks to reload once its access ends, and signs in again", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(await mcp(alice), dataPage);
  const url = `${dioramaOrigin(diorama.id)}/?view=board`;
  await page.goto(url);
  await signIn(page, alice);
  await expect(page.getByText("Ready")).toBeVisible();
  await page.getByLabel("Draft").fill("Not saved yet");

  await page.context().clearCookies();
  await click(page, "Write");
  await expect(page.getByText("unavailable")).toBeVisible();
  await expect(page.getByText(reloadNotice)).toBeVisible();
  await click(page, "Not now");
  await expect(page.getByText(reloadNotice)).toBeHidden();
  await expect(page.getByLabel("Draft")).toHaveValue("Not saved yet");

  await page.reload();
  await signIn(page, alice);
  await expect(page.getByRole("heading")).toHaveText("At /?view=board");
});

test("the notice on a diorama's own host reloads the page", async ({ page, mcp }) => {
  const diorama = await publish(await mcp(alice), dataPage);
  const url = `${dioramaOrigin(diorama.id)}/#costs`;
  await page.goto(url);
  await signIn(page, alice);
  await expect(page.getByText("Ready")).toBeVisible();

  await endPageAccess(page.context());
  await click(page, "Read");
  await click(page, "Reload");
  await expect(page.getByText("Ready")).toBeVisible();
  await click(page, "Read");
  await expect(page.getByText("Worked")).toBeVisible();
  await expect(page).toHaveURL(url);
});

test("the notice can be used over a page's open dialog, and stays once it closes", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(
    await mcp(alice),
    `${dataPage}<dialog><button id="close">Close</button></dialog>
<script>
  const dialog = document.querySelector("dialog");
  dialog.showModal();
  document.querySelector("#close").onclick = () => dialog.close();
</script>`,
  );
  await page.goto(`${dioramaOrigin(diorama.id)}/`);
  await signIn(page, alice);
  await expect(page.getByText("Ready")).toBeVisible();

  await endPageAccess(page.context());
  await page.locator("#read").dispatchEvent("click");
  await expect(page.getByText(reloadNotice)).toBeVisible();
  await click(page, "Close");
  await expect(page.getByText(reloadNotice)).toBeVisible();
  await click(page, "Not now");
  await expect(page.getByText(reloadNotice)).toBeHidden();

  await click(page, "Write");
  await expect(page.getByText(reloadNotice)).toBeVisible();
});

test("a diorama that can't reach its server doesn't ask to reload", async ({ page, mcp }) => {
  const diorama = await publish(await mcp(alice), dataPage);
  await page.goto(`${dioramaOrigin(diorama.id)}/`);
  await signIn(page, alice);
  await expect(page.getByText("Ready")).toBeVisible();

  await page.route("**/_diorama/data/**", async (route) => route.abort());
  await click(page, "Read");
  await expect(page.getByText("unavailable")).toBeVisible();
  await expect(page.getByText(reloadNotice)).toBeHidden();
});

test(
  "the app signs a framed page in again once its access ends",
  { tag: "@framed-page" },
  async ({ page, mcp }) => {
    const diorama = await publish(await mcp(alice), dataPage);
    await openSignedIn(page, `${diorama.url}?path=%2F%3Fview%3Dboard`, alice);
    const frame = page.frameLocator("#page");
    await expect(frame.getByRole("heading")).toHaveText("At /?view=board");
    await expect(frame.getByText("Ready")).toBeVisible();

    await endPageAccess(page.context());
    await click(frame, "Read");
    await expect(async () => {
      await click(frame, "Read");
      await expect(frame.getByText("Worked")).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await expect(frame.getByRole("heading")).toHaveText("At /?view=board");
    await expect(page.getByText(reloadNotice)).toBeHidden();
  },
);

test(
  "the app keeps a framed page whose write was refused until the person reloads it",
  { tag: "@framed-page" },
  async ({ page, mcp }) => {
    const diorama = await publish(await mcp(alice), dataPage);
    await openSignedIn(page, diorama.url, alice);
    const frame = page.frameLocator("#page");
    await expect(frame.getByText("Ready")).toBeVisible();
    await frame.getByLabel("Draft").fill("Not saved yet");

    await endPageAccess(page.context());
    await click(frame, "Write");
    await expect(page.getByText(reloadNotice)).toBeVisible();
    await expect(frame.getByLabel("Draft")).toHaveValue("Not saved yet");

    await click(page, "Reload");
    await expect(page.getByText(reloadNotice)).toBeHidden();
    await expect(frame.getByText("Ready")).toBeVisible();
    await click(frame, "Write");
    await expect(frame.getByText("Worked")).toBeVisible();
  },
);

test(
  "the app offers to sign in once the session ends, and keeps the page until then",
  { tag: "@framed-page" },
  async ({ page, mcp }) => {
    const diorama = await publish(await mcp(alice), dataPage);
    await openSignedIn(page, diorama.url, alice);
    const frame = page.frameLocator("#page");
    await expect(frame.getByText("Ready")).toBeVisible();
    await frame.getByLabel("Draft").fill("Not saved yet");

    await page.context().clearCookies();
    await click(frame, "Read");
    const notifications = page.getByRole("region", { name: "Notifications" });
    await expect(notifications).toContainText("Your session has ended.");
    await expect(frame.getByLabel("Draft")).toHaveValue("Not saved yet");
    expect(new URL(page.url()).origin).toBe(appUrl.origin);

    await notifications.getByRole("button", { name: "Sign in" }).click();
    await signIn(page, alice);
    await expect(page).toHaveURL(diorama.url);
    await expect(frame.getByText("Ready")).toBeVisible();
  },
);

test(
  "a tab whose session ended stays as it was until its person asks to sign in",
  { tag: "@framed-page" },
  async ({ page, mcp }) => {
    const diorama = await publish(await mcp(alice), dataPage);
    await openSignedIn(page, diorama.url, alice);
    const frame = page.frameLocator("#page");
    await expect(frame.getByText("Ready")).toBeVisible();
    await frame.getByLabel("Draft").fill("Not saved yet");
    await page.context().clearCookies();
    await click(frame, "Read");
    const notifications = page.getByRole("region", { name: "Notifications" });
    await expect(notifications).toContainText("Your session has ended.");

    const otherPage = await page.context().newPage();
    await openSignedIn(otherPage, homeUrl, alice);
    await otherPage.close();

    await click(frame, "Write");
    await expect(frame.getByText("unavailable")).toBeVisible();
    await expect(notifications).toContainText("Your session has ended.");
    await expect(frame.getByLabel("Draft")).toHaveValue("Not saved yet");

    await notifications.getByRole("button", { name: "Sign in" }).click();
    await expect(frame.getByText("Ready")).toBeVisible();
    await expect(page).toHaveURL(diorama.url);
    await click(frame, "Write");
    await expect(frame.getByText("Worked")).toBeVisible();
  },
);

test(
  "the app offers to sign in once the session ends, even over a dialog that nobody uses",
  { tag: "@framed-page" },
  async ({ page, browser, mcp }) => {
    test.setTimeout(120_000);
    const title = `Idle ${crypto.randomUUID()}`;
    const client = await mcp(alice);
    const first = await publish(client, "<h1>First</h1>", title);
    await publishVersion(client, first, `<title>${title}</title><h1>Idle</h1>`);
    await openSignedIn(page, first.url, alice);
    await expect(page.frameLocator("#page").getByRole("heading")).toHaveText("Idle");
    await chooseFromMenu(page, title, "Version history…");
    await expect(page.getByRole("dialog", { name: "Version history" })).toBeVisible();

    await using otherContext = await browser.newContext({ ignoreHTTPSErrors: true });
    await otherContext.addCookies(await page.context().cookies(appUrl.href));
    const otherPage = await otherContext.newPage();
    await otherPage.goto(appUrl.href);
    await otherPage.getByRole("button", { name: "Account" }).click();
    await otherPage.getByRole("button", { name: "Sign out" }).click();

    await expect(page.getByText("Your session has ended.")).toBeVisible({ timeout: 75_000 });
    // The open dialog hides the rest of the page from roles.
    await page.getByText("Sign in", { exact: true }).click();
    await signIn(page, alice);
    await expect(page).toHaveURL(first.url);
  },
);

test(
  "a chat's view signs a page in again once its access ends",
  { tag: "@framed-page" },
  async ({ page, mcp }) => {
    const { diorama, toolCalls } = await showInHost(page, await mcp(alice), {
      toolName: "create_diorama",
      args: { content: dataPage },
    });
    await expect(diorama.getByText("Ready")).toBeVisible();

    await page.context().clearCookies();
    await click(diorama, "Read");
    await expect(async () => {
      await click(diorama, "Read");
      await expect(diorama.getByText("Worked")).toBeVisible({ timeout: 1_000 });
    }).toPass();
    expect(toolCalls.filter((name) => name === "bootstrap_diorama_view")).toHaveLength(2);
  },
);
