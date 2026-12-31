import { adminPath } from "@diorama-server/core/orgs/org-paths";
import type { Page } from "@playwright/test";

import { alice, bob, carol, expect, test } from "../../src/fixtures.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { appUrl, homeUrl, orgSlug } from "../../src/stack.ts";

const adminUrl = new URL(adminPath(orgSlug), appUrl).href;

const openAccountMenu = async (page: Page) => page.getByRole("button", { name: "Account" }).click();

test("an admin creates a space and opens it to themselves, and the log shows it", async ({
  page,
  browser,
}) => {
  // The dialog offers the design group only after one of its members, here Carol, signs in.
  await using carolsContext = await browser.newContext({ ignoreHTTPSErrors: true });
  await openSignedIn(await carolsContext.newPage(), homeUrl, carol);
  const name = `Handbook ${crypto.randomUUID()}`;
  const spaces = page.getByRole("main").getByRole("listitem");
  const space = spaces.filter({ hasText: name });

  await openSignedIn(page, homeUrl, alice);
  await openAccountMenu(page);
  await page.getByRole("link", { name: "Admin" }).click();
  await expect(page).toHaveURL(adminUrl);

  await page.getByRole("button", { name: "New space" }).click();
  const creating = page.getByRole("dialog", { name: "New space" });
  await creating.getByRole("textbox", { name: "Name" }).fill(name);
  await expect(creating.getByRole("radio", { name: "Everyone in Diorama E2E" })).toBeChecked();
  await creating.getByRole("radio", { name: "One group" }).check();
  await expect(creating.getByRole("button", { name: "Create space" })).toBeDisabled();
  await creating
    .getByRole("combobox", { name: "Group" })
    .selectOption({ label: "design · 1 person" });
  await creating.getByRole("button", { name: "Create space" }).click();
  await expect(space).toContainText("design");

  await page.getByRole("button", { name: `Edit ${name}` }).click();
  const editing = page.getByRole("dialog", { name: "Edit space" });
  await expect(editing).not.toContainText("When you save");
  await editing.getByRole("radio", { name: "Everyone in Diorama E2E" }).check();
  await expect(editing).toContainText("Nobody loses access.");
  await expect(editing).toContainText(
    "This gives you access. You aren’t in design, but everyone in Diorama E2E can use the space.",
  );
  await editing.getByRole("button", { name: "Save" }).click();
  await expect(space).toContainText("Everyone in Diorama E2E");

  await page.getByRole("link", { name: "Activity" }).click();
  const entries = page.getByRole("listitem").filter({ hasText: name });
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText(`changed who can use the space ${name}`);
  await expect(entries.first()).toContainText(alice);
  await expect(entries.first()).toContainText("Gave themselves access");
  await expect(entries.last()).toContainText(`created the space ${name}`);

  await page.getByRole("link", { name: "Spaces" }).click();
  await expect(page).toHaveURL(adminUrl);
  await expect(space).toBeVisible();
});

test("a save whose answer is lost says so, and saving again sends the whole form", async ({
  page,
}) => {
  const name = `Handbook ${crypto.randomUUID()}`;
  const renamed = `Renamed ${crypto.randomUUID()}`;
  await openSignedIn(page, adminUrl, alice);
  await page.getByRole("button", { name: "New space" }).click();
  const creating = page.getByRole("dialog", { name: "New space" });
  await creating.getByRole("textbox", { name: "Name" }).fill(name);
  await creating.getByRole("button", { name: "Create space" }).click();
  await page.getByRole("button", { name: `Edit ${name}` }).click();

  const answer = Promise.withResolvers<undefined>();
  await page.route(
    "**/api/orgs/*/spaces/*",
    async (route) => {
      await route.fetch();
      await answer.promise;
      await route.abort();
    },
    { times: 1 },
  );
  const editing = page.getByRole("dialog", { name: "Edit space" });
  const nameField = editing.getByRole("textbox", { name: "Name" });
  await nameField.fill(renamed);
  await editing.getByRole("button", { name: "Save" }).click();
  await expect(editing.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await page.keyboard.press("Escape");
  answer.resolve(undefined);
  await expect(editing.getByRole("alert")).toContainText("The space couldn’t be saved.");

  await nameField.fill(name);
  await editing.getByRole("button", { name: "Save" }).click();
  await expect(editing).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: `Edit ${name}` })).toBeVisible();
  await expect(page.getByRole("button", { name: `Edit ${renamed}` })).toBeHidden();
});

test("somebody who isn't an admin finds no admin page", async ({ page }) => {
  await openSignedIn(page, homeUrl, bob);
  await openAccountMenu(page);
  await expect(page.getByRole("link", { name: "Account" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Admin" })).toBeHidden();

  const answerAt = async (url: string) => {
    const response = await page.goto(url);
    return { status: response?.status(), text: await page.getByRole("main").textContent() };
  };
  const missing = await answerAt(`${homeUrl}/missing`);
  expect(missing.status).toBe(404);
  expect(await answerAt(adminUrl)).toStrictEqual(missing);
  expect(await answerAt(`${adminUrl}/activity`)).toStrictEqual(missing);
  expect(await answerAt(`${adminUrl}/activity?page=none`)).toStrictEqual(missing);
});
