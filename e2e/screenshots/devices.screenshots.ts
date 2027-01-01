import { fileURLToPath } from "node:url";

import { expect, test } from "../src/fixtures.ts";
import { publishSample } from "../src/sample-pages.ts";
import { openSignedIn } from "../src/sign-in.ts";
import { demoPeople, dioramaOrigin } from "../src/stack.ts";

import { capture, colorSchemes } from "./capture.ts";

const { maya } = demoPeople;

const devicesUrl = "https://devices.test/";

const fileAt = (path: string) => fileURLToPath(new URL(path, import.meta.url));

test("devices", async ({ page, browser, mcp }) => {
  const diorama = await publishSample(await mcp(maya), "team-offsite");
  await using appContext = await browser.newContext({
    viewport: { width: 800, height: 440 },
    deviceScaleFactor: 2,
  });
  const app = await appContext.newPage();
  await openSignedIn(app, `${dioramaOrigin(diorama.id)}/`, maya);
  await app.getByRole("radio", { name: /^Goa/ }).check();
  await expect(app.getByText("You voted for Goa.")).toBeVisible();
  // Voting scrolled the page, and reloading would keep its place.
  await app.evaluate(() => {
    scrollTo(0, 0);
  });
  await expect(app.getByText(/^Goa leads/)).toBeVisible();
  await expect(app.locator("#picture .shown svg")).toBeVisible();

  await page.route(`${devicesUrl}**`, async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (name === "") await route.fulfill({ path: fileAt("devices.html") });
    else if (name.endsWith(".css")) {
      await route.fulfill({ path: fileAt(`../../packages/design-tokens/styles/${name}`) });
    } else {
      const slug = name.replace(/\.svg$/, "");
      await route.fulfill({
        path: fileAt(`../../packages/sample-pages/pages/${slug}/site/icon.svg`),
      });
    }
  });
  for (const colorScheme of colorSchemes) {
    /* oxlint-disable no-await-in-loop -- one page, in one colour scheme at a time */
    await app.emulateMedia({ colorScheme });
    const body = await app.screenshot({ animations: "disabled" });
    await page.route(`${devicesUrl}page-${colorScheme}.png`, async (route) =>
      route.fulfill({ body, contentType: "image/png" }),
    );
    /* oxlint-enable no-await-in-loop */
  }
  await page.goto(devicesUrl);
  await capture(page, "devices", { x: 0, y: 0, width: 1120, height: 640 });
});
