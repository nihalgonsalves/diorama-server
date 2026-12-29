import { alice, expect, test } from "../../src/fixtures.ts";
import { publishSample } from "../../src/sample-pages.ts";
import { openSignedIn } from "../../src/sign-in.ts";

for (const slug of ["content-origin", "assets"]) {
  test(`the ${slug} sample page passes all its checks in the shell`, async ({ page, mcp }) => {
    const diorama = await publishSample(await mcp(alice), slug);
    await openSignedIn(page, diorama.url, alice);

    await expect(page.frameLocator("#page").getByText(/All \d+ checks pass\./)).toBeVisible();
  });
}
