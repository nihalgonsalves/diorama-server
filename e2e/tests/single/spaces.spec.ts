import { spacesPath } from "@diorama-server/core/orgs/org-paths";

import { alice, bob, carol, expect, test } from "../../src/fixtures.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { appUrl, homeUrl, orgSlug } from "../../src/stack.ts";

const spacesUrl = new URL(spacesPath(orgSlug), appUrl).href;

test("anyone creates a space from the library, and others in the org find it", async ({
  page,
  browser,
}) => {
  const name = `Town hall ${crypto.randomUUID()}`;
  await openSignedIn(page, homeUrl, bob);
  await page.getByRole("link", { name: "Spaces" }).click();
  await expect(page).toHaveURL(spacesUrl);
  await page.getByRole("button", { name: "New space" }).click();
  const creating = page.getByRole("dialog", { name: "New space" });
  await creating.getByRole("textbox", { name: "Name" }).fill(name);
  await expect(creating.getByRole("radio", { name: "design" })).toBeHidden();
  await creating.getByRole("button", { name: "Create space" }).click();

  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Everyone in Diorama E2E");
  await expect(page.getByRole("main")).toContainText("Nothing here yet.");
  await page.getByRole("searchbox", { name: `Search ${name}` }).fill("missing");
  await expect(page.getByRole("main")).toContainText(`No results for “missing” in ${name}.`);
  await page.getByRole("link", { name: "Clear search" }).click();
  await expect(page.getByRole("main")).toContainText("Nothing here yet.");

  await using alicesContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const alicesPage = await alicesContext.newPage();
  await openSignedIn(alicesPage, spacesUrl, alice);
  await alicesPage.getByRole("link", { name }).click();
  await expect(alicesPage.getByRole("heading", { level: 1, name })).toBeVisible();
  await alicesPage
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Spaces" })
    .click();
  await expect(alicesPage).toHaveURL(spacesUrl);
});

test("a space for a group is missing for everyone outside it", async ({ page, browser }) => {
  const name = `Design ${crypto.randomUUID()}`;
  await openSignedIn(page, spacesUrl, carol);
  await page.getByRole("button", { name: "New space" }).click();
  const creating = page.getByRole("dialog", { name: "New space" });
  await creating.getByRole("textbox", { name: "Name" }).fill(name);
  await creating.getByRole("radio", { name: "design", exact: true }).check();
  await creating.getByRole("button", { name: "Create space" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  await using bobsContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const bobsPage = await bobsContext.newPage();
  await openSignedIn(bobsPage, spacesUrl, bob);
  await expect(bobsPage.getByRole("button", { name: "New space" })).toBeVisible();
  await expect(bobsPage.getByRole("link", { name })).toBeHidden();
  const response = await bobsPage.goto(page.url());
  expect(response?.status()).toBe(404);
});
