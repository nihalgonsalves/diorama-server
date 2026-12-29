import { expect, test } from "../../src/fixtures.ts";
import { stacks, storage } from "../../src/stack.ts";

// Only the Node server sends the scripts that the build compressed.
const scriptEncoding = storage === "workers" ? "gzip" : "br";

test("pages and scripts are compressed", async ({ page }) => {
  const scriptEncodings = new Set<string | undefined>();
  page.on("response", (response) => {
    if (response.request().resourceType() === "script") {
      scriptEncodings.add(response.headers()["content-encoding"]);
    }
  });
  const document = await page.goto(stacks.hosted.appUrl.href);
  expect(await document?.headerValue("content-encoding")).toBe("gzip");
  expect(scriptEncodings).toEqual(new Set([scriptEncoding]));
});
