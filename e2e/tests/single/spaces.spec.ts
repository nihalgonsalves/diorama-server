import { spacesPath } from "@diorama-server/core/orgs/org-paths";

import { alice, bob, carol, expect, test } from "../../src/fixtures.ts";
import { publish } from "../../src/mcp.ts";
import { chooseFromMenu } from "../../src/menus.ts";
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

test("a diorama moves into a space, where others use it, and back out", async ({
  page,
  browser,
  mcp,
}) => {
  const name = `Projects ${crypto.randomUUID()}`;
  const title = `Moving ${crypto.randomUUID()}`;
  const diorama = await publish(await mcp(alice), "<h1>Plan</h1>", title);
  await openSignedIn(page, spacesUrl, alice);
  await page.getByRole("button", { name: "New space" }).click();
  const creating = page.getByRole("dialog", { name: "New space" });
  await creating.getByRole("textbox", { name: "Name" }).fill(name);
  await creating.getByRole("button", { name: "Create space" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const spaceUrl = page.url();

  await page.goto(diorama.url);
  await chooseFromMenu(page, title, "Move to…");
  const moving = page.getByRole("dialog", { name: `Move “${title}”` });
  const confirm = moving.getByRole("button", { name: "Move", exact: true });
  await expect(confirm).toBeDisabled();
  await moving.getByRole("radio", { name }).check();
  await expect(moving.getByRole("list", { name: "What changes" })).toContainText(
    "data that only you can see now",
  );
  await confirm.click();
  await expect(moving).toBeHidden();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page).toHaveURL(spaceUrl);
  await expect(page.getByRole("link", { name: title })).toBeVisible();

  await using bobsContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const bobsPage = await bobsContext.newPage();
  await openSignedIn(bobsPage, spaceUrl, bob);
  await chooseFromMenu(bobsPage, title, "User data…");
  const userData = bobsPage.getByRole("dialog", { name: `User data in “${title}”` });
  await expect(userData).toContainText("has no user data yet");
  await userData.getByRole("button", { name: "Close" }).click();
  await chooseFromMenu(bobsPage, title, "Move to…");
  const takingOut = bobsPage.getByRole("dialog", { name: `Move “${title}”` });
  await takingOut.getByRole("radio", { name: "Your library" }).check();
  await bobsPage.context().setOffline(true);
  await takingOut.getByRole("button", { name: "Move", exact: true }).click();
  await expect(takingOut).toContainText("The diorama couldn’t be moved. Try again.");
  await bobsPage.context().setOffline(false);
  await takingOut.getByRole("button", { name: "Move", exact: true }).click();
  await expect(takingOut).toBeHidden();
  await expect(bobsPage.getByRole("link", { name: title })).toBeHidden();
  await bobsPage.goto(homeUrl);
  await expect(bobsPage.getByRole("link", { name: title })).toBeVisible();

  const response = await page.goto(diorama.url);
  expect(response?.status()).toBe(404);
});
