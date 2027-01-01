import {
  archivedStateSchema,
  listDioramasOutputSchema,
  pinnedStateSchema,
} from "@diorama-server/server/shared/diorama-tools";
import type { Client } from "@modelcontextprotocol/client";

import { expect, test } from "../src/fixtures.ts";
import { callTool } from "../src/mcp.ts";
import { publishSample } from "../src/sample-pages.ts";
import { shareDiorama } from "../src/sharing.ts";
import { openSignedIn } from "../src/sign-in.ts";
import { demoPeople, homeUrl } from "../src/stack.ts";

import { capture, showDefaultAppName } from "./capture.ts";

const { maya, jo } = demoPeople;

// The library lists pinned dioramas again by when they changed: these come first, so that their
// second cards are below the picture.
const pinned = [
  { slug: "quarterly-report", updated: "last week" },
  { slug: "task-board", updated: "2 weeks ago" },
  { slug: "team-offsite", updated: "last week" },
];
const recent = [
  { slug: "slideshow", updated: "3 days ago" },
  { slug: "word-ladder", updated: "yesterday" },
  { slug: "trip-expenses", updated: "2 hours ago" },
];

const archiveAll = async (client: Client) => {
  const { dioramas } = await callTool(client, listDioramasOutputSchema, "list_dioramas", {
    scope: "owned",
    limit: 100,
  });
  await Promise.all(
    dioramas.map(async ({ id }) =>
      callTool(client, archivedStateSchema, "archive_diorama", { diorama_id: id }),
    ),
  );
};

test.use({
  launchOptions: { args: ["--window-size=1040,1100", "--force-device-scale-factor=2"] },
});

test("library", async ({ page, browser, mcp }) => {
  const [mayas, jos] = await Promise.all([mcp(maya), mcp(jo)]);
  await Promise.all([archiveAll(mayas), archiveAll(jos)]);

  const updatedByTitle = new Map<string, string>();
  for (const { slug, updated } of [...pinned, ...recent]) {
    /* oxlint-disable no-await-in-loop -- the library lists them in the order they're published */
    const isJos = slug === "word-ladder";
    const { id, title, url } = await publishSample(isJos ? jos : mayas, slug);
    updatedByTitle.set(title, updated);
    if (isJos) {
      await using josContext = await browser.newContext();
      await openSignedIn(await josContext.newPage(), url, jo);
      await shareDiorama(josContext, id, { people: { [maya]: "viewer" } });
    }
    if (pinned.some((diorama) => diorama.slug === slug)) {
      await callTool(mayas, pinnedStateSchema, "pin_diorama", { diorama_id: id, pinned: true });
    }
    /* oxlint-enable no-await-in-loop */
  }

  await openSignedIn(page, homeUrl, maya);
  const cards = page.getByRole("listitem").filter({ has: page.locator("time") });
  await expect(cards).toHaveCount(2 * pinned.length + recent.length);
  await expect(page.getByRole("button", { name: "List", exact: true })).toBeEnabled();
  await showDefaultAppName(page);
  await page.getByText(/^Everyone at /).evaluate((tab) => {
    tab.textContent = "Everyone at Example";
  });
  for (const [title, updated] of updatedByTitle) {
    // oxlint-disable-next-line no-await-in-loop -- one page, in order
    await cards
      .filter({ hasText: title })
      .first()
      .locator("time")
      .evaluate((time, text) => {
        time.textContent = text;
      }, updated);
  }
  await page.evaluate(async () =>
    Promise.all([...document.images].map(async (image) => image.decode())),
  );
  const lastRecent = await cards.nth(pinned.length + recent.length - 1).boundingBox();
  if (lastRecent === null) throw new Error("Nothing to capture");
  await capture(page, "library", {
    x: 0,
    y: 0,
    // Without the space kept for a scrollbar.
    width: await page.evaluate(() => document.body.getBoundingClientRect().width),
    height: lastRecent.y + lastRecent.height + 10,
  });
});
