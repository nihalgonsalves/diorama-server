import { emailTextTo } from "../../src/emails.ts";
import { alice, bob, expect, test } from "../../src/fixtures.ts";
import { hostedTarget, signInWithGoogle } from "../../src/hosted.ts";
import { connectMcp, publish } from "../../src/mcp.ts";
import { chooseFromMenu } from "../../src/menus.ts";

test("someone accepts an emailed invitation with another account", async ({ page, browser }) => {
  const { client } = await connectMcp(browser, alice, { target: hostedTarget });
  const title = `Invitations ${crypto.randomUUID()}`;
  const diorama = await publish(client, "<!doctype html><h1>For guests</h1>", title);
  await client.close();
  const invitedEmail = `${crypto.randomUUID()}@example.com`;

  await page.goto(diorama.url);
  await signInWithGoogle(page, alice);
  await chooseFromMenu(page, title, "Share…");
  const dialog = page.getByRole("dialog", { name: `Share ${title}` });
  await dialog.getByRole("textbox", { name: "Invite people by email" }).fill(invitedEmail);
  await dialog.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "1 invitation sent." })).toBeVisible();
  const pending = dialog.getByRole("list", { name: "Pending invitations" });
  await expect(pending.getByRole("listitem")).toContainText(invitedEmail);

  const text = await emailTextTo(invitedEmail);
  expect(text).toContain(alice);
  expect(text).not.toContain(title);
  const link = /https:\S+\/invitations\/\S+/.exec(text)?.[0] ?? "";

  await using guestContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const guestPage = await guestContext.newPage();
  await guestPage.goto(link);
  await signInWithGoogle(guestPage, bob);
  await expect(guestPage.getByText(title)).toBeVisible();
  await expect(guestPage.getByText(bob)).toBeVisible();
  await guestPage.getByRole("button", { name: "Accept" }).click();
  await expect(guestPage.frameLocator("#page").getByRole("heading")).toHaveText("For guests");

  await guestPage.goto(link);
  await expect(
    guestPage.getByRole("heading", { name: "This invitation doesn’t work any more" }),
  ).toBeVisible();

  await page.reload();
  const guest = dialog
    .getByRole("list", { name: "Guests from outside your organization" })
    .getByRole("listitem");
  await expect(guest).toContainText(bob);
  await expect(guest).toContainText(`Invited as ${invitedEmail}`);
  await expect(pending).toBeHidden();
});
