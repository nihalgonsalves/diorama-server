import { expect, test } from "../../src/fixtures.ts";
import { connectMcp } from "../../src/mcp.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { appUrl, homeUrl } from "../../src/stack.ts";
import { expectToIgnoreFastClicks } from "../../src/stolen-clicks.ts";

test("a person changes what an app may do and disconnects it on their account page, and it can't refresh its token", async ({
  page,
  browser,
  finder,
}) => {
  const { client, clientId, provider } = await connectMcp(browser, finder);
  await client.close();
  const name = provider.clientMetadata.client_name ?? "";
  await openSignedIn(page, homeUrl, finder);

  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("link", { name: "Account" }).click();
  await expect(page.getByRole("region", { name: "Profile" })).toContainText(finder);
  const row = page
    .getByRole("region", { name: "Connected apps" })
    .getByRole("listitem")
    .filter({ hasText: name });
  await expect(row).toContainText("Unverified name");
  const connectClaude = page.getByRole("link", { name: "Claude" });
  const claudeUrl = new URL((await connectClaude.getAttribute("href")) ?? "");
  expect(claudeUrl.searchParams.get("connectorUrl")).toBe(new URL("/mcp", appUrl).href);

  await expect(row).toContainText("Can’t manage sharing");
  await expect(row).toContainText("Can send feedback");
  const manage = row.getByRole("button", { name: "Manage" });
  const dialog = page.getByRole("dialog", { name: `Manage ${name}` });
  await manage.click();
  await expectToIgnoreFastClicks(dialog.getByRole("button", { name: "Save" }));
  await dialog.getByRole("checkbox", { name: "Manage sharing" }).check();
  await dialog.getByRole("checkbox", { name: "Send feedback" }).uncheck();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("Can manage sharing");
  await expect(row).toContainText("Can’t send feedback");

  await manage.click();
  await expect(dialog.getByRole("checkbox", { name: "Manage sharing" })).toBeChecked();
  await dialog.getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(row).toBeHidden();

  const tokens = await provider.tokens();
  const refresh = await fetch(new URL("/oauth/token", appUrl), {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: tokens?.refresh_token ?? "",
    }),
  });
  expect(refresh.status).toBe(400);
  expect(await refresh.json()).toMatchObject({ error: "invalid_grant" });
});

test("a person signs out their other browsers on their account page", async ({
  page,
  browser,
  finder,
}) => {
  await using otherContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const other = await otherContext.newPage();
  await openSignedIn(other, homeUrl, finder);
  await openSignedIn(page, homeUrl, finder);

  await page.goto(new URL("/account", appUrl).href);
  const sessions = page.getByRole("region", { name: "Active sessions" });
  await expect(sessions.getByRole("listitem").first()).toContainText("This browser");
  await sessions.getByRole("button", { name: "Sign out others" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Sign out others" }).click();
  await expect(sessions.getByRole("listitem")).toHaveCount(1);

  await other.goto(homeUrl);
  await expect(other).not.toHaveURL(homeUrl);
  await page.reload();
  await expect(sessions).toBeVisible();
});

test("the open account page follows browsers and apps that come and go", async ({
  page,
  browser,
  finder,
}) => {
  await openSignedIn(page, new URL("/account", appUrl).href, finder);
  const sessions = page.getByRole("region", { name: "Active sessions" }).getByRole("listitem");
  await expect(sessions.filter({ hasText: "This browser" })).toBeVisible();
  const signedInBefore = await sessions.count();

  await using otherContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const other = await otherContext.newPage();
  await openSignedIn(other, homeUrl, finder);
  await expect(sessions).toHaveCount(signedInBefore + 1);
  await other.getByRole("button", { name: "Account" }).click();
  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(sessions).toHaveCount(signedInBefore);

  const { client, clientId, provider } = await connectMcp(browser, finder);
  await client.close();
  const app = page
    .getByRole("region", { name: "Connected apps" })
    .getByRole("listitem")
    .filter({ hasText: provider.clientMetadata.client_name ?? "" });
  await expect(app).toBeVisible();
  const tokens = await provider.tokens();
  const revocation = await fetch(new URL("/oauth/revoke", appUrl), {
    method: "POST",
    body: new URLSearchParams({ client_id: clientId, token: tokens?.refresh_token ?? "" }),
  });
  expect(revocation.status).toBe(200);
  await expect(app).toBeHidden();
});
