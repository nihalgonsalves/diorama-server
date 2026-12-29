import { alice, expect, test } from "../../src/fixtures.ts";
import { publish } from "../../src/mcp.ts";
import { appUrl, dioramaOrigin } from "../../src/stack.ts";

test("every link has the app's preview, which tells nothing about the diorama", async ({
  request,
  mcp,
}) => {
  const diorama = await publish(await mcp(alice), "<!doctype html><title>Secret plans</title>");

  const pages = await Promise.all(
    [diorama.url, `${dioramaOrigin(diorama.id)}/`].map(async (url) =>
      (await request.get(url)).text(),
    ),
  );
  const images = pages.map(
    (html) => /<meta property="og:image" content="([^"]*)"\/>/.exec(html)?.[1] ?? "",
  );
  const [image = ""] = images;
  expect(images).toStrictEqual([image, image]);
  expect(image.replace(/\?v=[0-9a-f]{16}$/, "")).toBe(new URL("/link-preview.png", appUrl).href);
  for (const html of pages) {
    expect(html).toContain('<meta property="og:title" content="Page &amp; Stage"/>');
    expect(html).not.toContain("Secret plans");
  }
  expect((await request.get(image)).headers()).toMatchObject({
    "content-type": "image/png",
    "cache-control": "public, max-age=31536000, immutable",
    "cross-origin-resource-policy": "cross-origin",
  });
});
