import { alice, expect, test } from "../../src/fixtures.ts";
import { signIn } from "../../src/sign-in.ts";
import { stacks } from "../../src/stack.ts";

test("docs are Markdown for clients that prefer it", async ({ request }) => {
  const connect = await request.get("/docs/how-to/connect", {
    headers: { accept: "text/markdown, text/html, */*" },
  });
  expect(connect.headers()["content-type"]).toBe("text/markdown; charset=utf-8");
  expect(connect.headers()["vary"]).toMatch(/\baccept\b(?!-)/i);
  const markdown = await connect.text();
  expect(markdown).toMatch(/^# Connect an agent\n/);
  expect(markdown).toContain(new URL("/mcp", stacks.single.appUrl).href);
  expect(markdown).toContain("```\n*.content.localhost\n```");
  expect(markdown).toContain("### Claude Code");
  expect(markdown).toContain("The link needs VS Code installed");
  expect(markdown).not.toMatch(/<(ServerAddress|AppGuides|FileTransferHosts|Accordion)/);
  expect(markdown).toContain("(/docs/tutorials/first-diorama)");

  const index = await request.get("/docs", { headers: { accept: "text/markdown" } });
  expect(await index.text()).toContain("(/docs/how-to/connect)");
});

for (const path of ["/docs", "/docs/how-to/connect"]) {
  test(`people can open ${path} as Markdown`, async ({ page }) => {
    await page.goto(path);
    const title = await page.getByRole("heading", { level: 1 }).innerText();
    const opened = page.waitForEvent("popup");
    await page.getByRole("link", { name: "View as Markdown" }).click();
    await expect((await opened).locator("body")).toContainText(`# ${title}`);
  });
}

test("docs are HTML for browsers and for unknown pages", async ({ page, request }) => {
  const response = await page.goto("/docs/how-to/connect");
  expect(response?.headers()["content-type"]).toMatch(/^text\/html/);
  expect(response?.headers()["vary"]).toMatch(/\baccept\b(?!-)/i);
  await expect(page.getByRole("heading", { name: "Connect an agent" })).toBeVisible();
  expect(response?.headers()["x-robots-tag"]).toBe("noindex");

  const missing = await request.get("/docs/missing", { headers: { accept: "text/markdown" } });
  expect(missing.status()).toBe(404);
});

test("self-hosting guides open on the project's site", async ({ page, request }) => {
  const guide = "/docs/explanation/self-hosting/security";
  const guideOnProjectSite = `https://diorama.town${guide}`;
  for (const [path, location] of [
    [guide, guideOnProjectSite],
    [`${guide}.md`, `${guideOnProjectSite}.md`],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one request at a time
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers()["location"]).toBe(location);
  }

  await page.goto("/docs/explanation/privacy");
  await expect(page.getByRole("link", { name: "security model" })).toHaveAttribute(
    "href",
    guideOnProjectSite,
  );
  const markdown = await request.get("/docs/explanation/privacy.md");
  expect(await markdown.text()).toContain(`(${guideOnProjectSite})`);
});

test("examples show the reader's own details only while they're signed in", async ({
  page,
  browser,
}) => {
  await page.goto("/");
  await signIn(page, alice);
  await page.goto("/docs/how-to/sharing");
  const example = page.getByRole("figure");
  await expect(example).toContainText("Everyone at Diorama E2E");
  await expect(example).toContainText(alice);
  await expect(example).toContainText("Jo");

  await using visitor = await browser.newContext();
  const visitorPage = await visitor.newPage();
  await visitorPage.goto("/docs/how-to/sharing");
  await expect(visitorPage.getByRole("figure")).toContainText("Everyone at Acme");
});

test("docs show screenshots, which match the colour scheme", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    /* oxlint-disable no-await-in-loop -- one colour scheme at a time */
    await page.emulateMedia({ colorScheme });
    await page.goto("/docs/how-to/comments");
    const screenshot = page.getByRole("img", { name: /^Jo’s comment/ });
    await expect
      .poll(async () =>
        screenshot.evaluate((image: HTMLImageElement) =>
          image.naturalWidth > 0 ? image.currentSrc : "not loaded",
        ),
      )
      .toContain(`/assets/comments-${colorScheme}`);
    /* oxlint-enable no-await-in-loop */
  }
});
