import { alice, expect, test } from "../../src/fixtures.ts";
import { publishFiles } from "../../src/mcp.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { dioramaOrigin } from "../../src/stack.ts";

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
