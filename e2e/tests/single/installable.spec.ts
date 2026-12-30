import { alice, expect, test } from "../../src/fixtures.ts";
import { publishFiles } from "../../src/mcp.ts";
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
