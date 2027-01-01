import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import type { Locator, Page } from "@playwright/test";
import sharp from "sharp";

import { appName } from "../src/app-name.ts";
import { expect, test } from "../src/fixtures.ts";
import { hostStyles, showInHost } from "../src/host.ts";
import { publishSample } from "../src/sample-pages.ts";
import { shareDiorama } from "../src/sharing.ts";
import { openSignedIn } from "../src/sign-in.ts";
import { demoPeople } from "../src/stack.ts";

const { maya, jo, zoe } = demoPeople;

const imagesDir = new URL("../../apps/server/src/assets/screenshots/", import.meta.url);

const offsiteDir = new URL("../../packages/sample-pages/pages/team-offsite/site/", import.meta.url);
const themeFile = new URL("../../packages/design-tokens/styles/theme.css", import.meta.url);

const showDefaultAppName = async (page: Page) => {
  const shown = page.getByText(appName, { exact: true });
  await shown.evaluate((element) => {
    element.textContent = "Diorama";
  });
};

const padding = 24;

const areaAround = async (...locators: Locator[]) => {
  const boxes = await Promise.all(
    locators.map(async (locator) => {
      const box = await locator.boundingBox();
      if (box === null) throw new Error("Nothing to capture");
      return box;
    }),
  );
  const x = Math.min(...boxes.map((box) => box.x)) - padding;
  const y = Math.min(...boxes.map((box) => box.y)) - padding;
  const right = Math.max(...boxes.map((box) => box.x + box.width)) + padding;
  const bottom = Math.max(...boxes.map((box) => box.y + box.height)) + padding;
  return { x, y, width: right - x, height: bottom - y };
};

const capture = async (
  page: Page,
  name: "chat" | "overview" | "comments",
  clip?: Awaited<ReturnType<typeof areaAround>>,
) => {
  for (const colorScheme of ["light", "dark"] as const) {
    /* oxlint-disable no-await-in-loop -- one page, in one colour scheme at a time */
    await page.emulateMedia({ colorScheme });
    const screenshot = await page.screenshot({
      animations: "disabled",
      ...(clip && { clip }),
    });
    await sharp(screenshot)
      .webp({ lossless: true, effort: 6 })
      .toFile(fileURLToPath(new URL(`${name}-${colorScheme}.webp`, imagesDir)));
    /* oxlint-enable no-await-in-loop */
  }
};

test("chat, overview and comments", async ({ page, browser, mcp }) => {
  const [owner] = await Promise.all([mcp(maya), mcp(jo), mcp(zoe)]);
  const diorama = await publishSample(owner, "team-offsite");
  await openSignedIn(page, diorama.url, maya);
  await shareDiorama(page.context(), diorama.id, {
    people: { [jo]: "commenter", [zoe]: "viewer" },
  });

  await using josContext = await browser.newContext();
  await using zoesContext = await browser.newContext();
  const josPage = await josContext.newPage();
  const zoesPage = await zoesContext.newPage();
  await Promise.all([
    openSignedIn(josPage, diorama.url, jo),
    openSignedIn(zoesPage, diorama.url, zoe),
  ]);
  const votes = [
    { voterPage: page, place: "Goa" },
    { voterPage: josPage, place: "Goa" },
    { voterPage: zoesPage, place: "Berlin" },
  ];
  await Promise.all(
    votes.map(async ({ voterPage, place }) => {
      const offsite = voterPage.frameLocator("#page");
      await offsite.getByRole("radio", { name: new RegExp(`^${place}`) }).check();
      await expect(offsite.getByText(`You voted for ${place}.`)).toBeVisible();
    }),
  );

  await page.reload();
  const offsite = page.frameLocator("#page");
  await expect(offsite.getByText("Goa leads with 2 votes")).toBeVisible();
  await expect(offsite.locator("#picture .shown svg")).toBeVisible();
  await showDefaultAppName(page);
  await capture(page, "overview");

  const theme = await readFile(themeFile, "utf8");
  const themeColors: Record<string, string> = {};
  for (const [, name = "", value = ""] of theme.matchAll(
    /^ *(--color-(?:background|text|border|ring)-(?!brand|on-brand)[\w-]+): ([^;]+);/gm,
  )) {
    // The high-contrast values come later in the file.
    themeColors[name] ??= value;
  }
  const hostPage = await page.context().newPage();
  const { diorama: offsiteInChat } = await showInHost(hostPage, owner, {
    toolName: "open_diorama",
    args: { diorama_id: diorama.id },
    hostContext: {
      displayMode: "fullscreen",
      styles: { variables: hostStyles(themeColors) },
      availableDisplayModes: ["inline", "fullscreen"],
      containerDimensions: { width: 620, height: 740 },
    },
  });
  await hostPage.route("**/preview.svg", async (route) =>
    route.fulfill({ path: fileURLToPath(new URL("preview.svg", offsiteDir)) }),
  );
  await hostPage.addStyleTag({ content: theme });
  const chat = await readFile(new URL("chat.html", import.meta.url), "utf8");
  await hostPage.locator("body").evaluate((body, html) => {
    body.insertAdjacentHTML("afterbegin", html);
  }, chat);
  await expect(offsiteInChat.getByText("Goa leads with 2 votes")).toBeVisible();
  await expect(offsiteInChat.locator("#picture .shown svg")).toBeVisible();
  await hostPage.locator("#chat img").evaluate(async (image: HTMLImageElement) => image.decode());
  await capture(hostPage, "chat", { x: 0, y: 0, width: 1120, height: 740 });

  await josPage
    .getByRole("toolbar", { name: "Comments" })
    .getByRole("button", { name: "Comment", exact: true })
    .click();
  await josPage.frameLocator("#page").getByText("7 to 9 May").click();
  const composer = josPage.getByRole("form", { name: "New comment" });
  await composer
    .getByRole("textbox", { name: "Comment" })
    .fill("Could we go a week later? I’m away on the 7th.");
  await composer.getByRole("button", { name: "Comment" }).click();
  await expect(composer).toBeHidden();

  await page.getByRole("button", { name: /^Comment 1:/ }).click();
  const thread = page.getByRole("dialog", { name: "Comment thread" });
  await expect(thread).toBeVisible();
  await capture(
    page,
    "comments",
    await areaAround(offsite.locator("header"), offsite.locator("main")),
  );
});
