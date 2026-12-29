import { alice, expect, test } from "../../src/fixtures.ts";
import { publishSample } from "../../src/sample-pages.ts";
import { openSignedIn } from "../../src/sign-in.ts";

test("a page loads its own files and nothing from other hosts", async ({ page, mcp }) => {
  const diorama = await publishSample(await mcp(alice), "content-policy");
  await openSignedIn(page, diorama.url, alice);

  await expect(page.frameLocator("#page").getByText(/All \d+ checks pass\./)).toBeVisible();
});
