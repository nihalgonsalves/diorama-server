import { alice, expect, test } from "../../src/fixtures.ts";
import { expectHydrated } from "../../src/hydration.ts";
import { publish } from "../../src/mcp.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { homeUrl } from "../../src/stack.ts";

test("a page that can't be loaded says so, and loads once reloaded", async ({ page, mcp }) => {
  const title = `Unreachable ${crypto.randomUUID()}`;
  const diorama = await publish(await mcp(alice), "<h1>Reached</h1>", title);
  await openSignedIn(page, homeUrl, alice);
  const link = page.getByRole("link", { name: title });
  await expectHydrated(link);

  await page.route("**/RSC/**", async (route) => route.abort());
  await link.click();
  await expect(page.getByRole("heading", { name: "This page couldn't be loaded" })).toBeVisible();
  await expect(page).toHaveURL(diorama.url);

  await page.unroute("**/RSC/**");
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.frameLocator("#page").getByRole("heading", { name: "Reached" })).toBeVisible();
});
