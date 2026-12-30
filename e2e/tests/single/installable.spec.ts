import { openPath } from "@diorama-server/core/content/content-hosts";
import { uuidFromTypeId } from "@diorama-server/core/type-ids";

import { alice, expect, test } from "../../src/fixtures.ts";
import { publish, publishFiles } from "../../src/mcp.ts";
import { chooseFromMenu } from "../../src/menus.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { dioramaOrigin, homeUrl } from "../../src/stack.ts";

declare global {
  var installedManifests: string[];
}

// The default headless shell reports no errors for any page.
test.use({ channel: "chromium" });

const icon =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="teal"/></svg>';

const appSettings = { "the default icon": {}, "its own icon": { icon: "icon.svg" } };

for (const [name, app] of Object.entries(appSettings)) {
  test(`a browser can install a diorama with ${name}`, async ({ page, mcp }) => {
    const diorama = await publishFiles(await mcp(alice), {
      "index.html": "<!doctype html><title>Chores</title><h1>Chores</h1>",
      "icon.svg": icon,
      "diorama.json": JSON.stringify({ version: 1, app }),
    });
    await openSignedIn(page, `${dioramaOrigin(diorama.id)}/`, alice);
    await expect(page.getByRole("heading", { name: "Chores" })).toBeVisible();

    const devTools = await page.context().newCDPSession(page);
    const { installabilityErrors } = await devTools.send("Page.getInstallabilityErrors");
    // Playwright's contexts are incognito, where Chromium installs nothing.
    expect(installabilityErrors.map(({ errorId }) => errorId)).toEqual(["in-incognito"]);
  });
}

const iPhone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const mac =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const androidChrome =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const desktopFirefox =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0";

const withoutInstallPrompt = () => {
  Reflect.deleteProperty(Navigator.prototype, "install");
};

const browsersWithSteps = {
  "iPhone Safari": { options: { userAgent: iPhone, hasTouch: true }, step: "Add to Home Screen" },
  // Playwright's touch screens have one touch point, and an iPad's has five.
  "iPad Safari": {
    options: { userAgent: mac, hasTouch: true },
    touchPoints: 5,
    step: "Add to Home Screen",
  },
  "Mac Safari": { options: { userAgent: mac }, step: "Add to Dock…" },
  "Android Chrome": {
    options: { userAgent: androidChrome, hasTouch: true },
    step: "Install and create shortcut",
  },
};

for (const [name, { options, step, ...device }] of Object.entries(browsersWithSteps)) {
  test(`the diorama's menu says how to install it in ${name}`, async ({ browser, mcp }) => {
    const title = `Chores ${crypto.randomUUID()}`;
    const diorama = await publish(await mcp(alice), `<!doctype html><title>${title}</title>`);
    await using context = await browser.newContext({ ...options, ignoreHTTPSErrors: true });
    await context.addInitScript(withoutInstallPrompt);
    if ("touchPoints" in device) {
      await context.addInitScript((touchPoints) => {
        Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => touchPoints });
      }, device.touchPoints);
    }
    const page = await context.newPage();
    await openSignedIn(page, homeUrl, alice);
    await chooseFromMenu(page, title, "Install as app…");

    const dialog = page.getByRole("dialog", { name: `Install “${title}”` });
    await expect(dialog).toContainText(step);
    await expect(dialog.getByRole("link", { name: "Open diorama" })).toHaveAttribute(
      "href",
      openPath(uuidFromTypeId(diorama.id)),
    );
  });
}

test("the diorama's menu offers no install where the browser has no way to", async ({
  browser,
  mcp,
}) => {
  const title = `Chores ${crypto.randomUUID()}`;
  await publish(await mcp(alice), `<!doctype html><title>${title}</title>`);
  await using context = await browser.newContext({
    userAgent: desktopFirefox,
    ignoreHTTPSErrors: true,
  });
  await context.addInitScript(withoutInstallPrompt);
  const page = await context.newPage();
  await openSignedIn(page, homeUrl, alice);
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Install as app…" })).toHaveCount(0);
});

test("the diorama's menu installs it from the app", async ({ page, mcp, playwright }) => {
  const title = `Chores ${crypto.randomUUID()}`;
  const diorama = await publishFiles(await mcp(alice), {
    "index.html": `<!doctype html><title>${title}</title>`,
    "icon.svg": icon,
  });
  // Chromium's own dialog is outside the page, and needs a person.
  await page.addInitScript(() => {
    globalThis.installedManifests = [];
    Object.assign(navigator, {
      install: async ({ manifest }: { manifest: string }) => {
        installedManifests.push(manifest);
      },
    });
  });
  await openSignedIn(page, homeUrl, alice);
  await chooseFromMenu(page, title, "Install as app…");
  await expect.poll(async () => page.evaluate(() => installedManifests)).toHaveLength(1);
  const [manifestUrl = ""] = await page.evaluate(() => installedManifests);
  expect(new URL(manifestUrl).origin).toBe(dioramaOrigin(diorama.id));

  await using signedOut = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const manifest = await signedOut.get(manifestUrl, {
    headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" },
  });
  expect(await manifest.json()).toMatchObject({ name: title, id: "/" });
});
