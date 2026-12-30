import { alice, bob, expect, test } from "../../src/fixtures.ts";
import { addGuest, hostedTarget, signInWithGoogle } from "../../src/hosted.ts";
import { connectMcp, publish } from "../../src/mcp.ts";
import { chooseFromMenu, listTab } from "../../src/menus.ts";
import { stacks } from "../../src/stack.ts";

test("a guest from another organisation opens a diorama until its owner removes them", async ({
  page,
  browser,
}) => {
  const { client } = await connectMcp(browser, alice, { target: hostedTarget });
  const title = `Guests ${crypto.randomUUID()}`;
  const diorama = await publish(client, "<!doctype html><h1>For guests</h1>", title);
  await client.close();

  await using guestContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const guestPage = await guestContext.newPage();
  await guestPage.goto(diorama.url);
  await signInWithGoogle(guestPage, bob);
  await expect(guestPage.getByRole("heading", { name: "Not found" })).toBeVisible();

  await addGuest(diorama.id, bob, "viewer");
  await guestPage.goto(stacks.hosted.appUrl.href);
  await listTab(guestPage, "Shared with me").click();
  await guestPage.getByRole("link", { name: title }).click();
  await expect(guestPage.frameLocator("#page").getByRole("heading")).toHaveText("For guests");
  const comment = guestPage
    .getByRole("toolbar", { name: "Comments" })
    .getByRole("button", { name: "Comment", exact: true });
  await expect(comment).toBeHidden();

  await page.goto(diorama.url);
  await signInWithGoogle(page, alice);
  await chooseFromMenu(page, title, "Share…");
  const dialog = page.getByRole("dialog", { name: `Share ${title}` });
  const guests = dialog
    .getByRole("list", { name: "Guests from outside your organisation" })
    .getByRole("listitem");
  await expect(guests).toHaveCount(1);
  const roleMenu = guests.getByRole("button", { name: /^Role for/ });

  await roleMenu.click();
  await expect(page.getByRole("menuitemradio")).toHaveCount(2);
  await page.getByRole("menuitemradio", { name: /^Commenter/ }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Role changed." })).toBeVisible();
  await expect(comment).toBeVisible();

  await roleMenu.click();
  await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Access removed." })).toBeVisible();
  await expect(guests).toHaveCount(0);
  await expect(guestPage.locator("#page")).toBeHidden();
  expect((await guestPage.reload())?.status()).toBe(404);
});
