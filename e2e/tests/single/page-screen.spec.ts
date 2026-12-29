import { alice, expect, test } from "../../src/fixtures.ts";
import { publishSample } from "../../src/sample-pages.ts";
import { openSignedIn } from "../../src/sign-in.ts";

test("a page goes full screen from the shell", async ({ page, mcp }) => {
  const diorama = await publishSample(await mcp(alice), "screen");
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");

  await frame.getByRole("button", { name: "Fill the screen" }).click();
  await expect(frame.locator("#fullscreen-result")).toHaveText("Allowed");
});

test("a page locks the pointer from the shell", async ({ page, mcp, browserName }) => {
  test.skip(browserName === "webkit", "Playwright's WebKit refuses it without a focused window");
  const diorama = await publishSample(await mcp(alice), "screen");
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");

  await frame.getByRole("button", { name: "Lock the pointer" }).click();
  await expect(frame.locator("#lock-result")).toHaveText("Allowed");
});
