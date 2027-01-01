import { expect, test } from "@playwright/test";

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
  expect(markdown).toContain("### Claude Code");
  expect(markdown).toContain("The link needs VS Code installed");
  expect(markdown).not.toMatch(/<(ServerAddress|AppGuides)/);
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

  const missing = await request.get("/docs/missing", { headers: { accept: "text/markdown" } });
  expect(missing.status()).toBe(404);
});
