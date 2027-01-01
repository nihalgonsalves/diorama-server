import { alice, expect, test } from "../../src/fixtures.ts";
import { signInWithGoogle } from "../../src/hosted.ts";
import { stacks } from "../../src/stack.ts";

const { appUrl } = stacks.hosted;

test("a visitor finds how to connect an app on the home page, then signs in", async ({ page }) => {
  const refusals: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) refusals.push(message.text());
  });
  await page.goto(appUrl.href);

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();

  const claude = page.getByRole("link", { name: "Claude" });
  const claudeUrl = new URL((await claude.getAttribute("href")) ?? "");
  expect(claudeUrl.searchParams.get("connectorUrl")).toBe(new URL("/mcp", appUrl).href);
  await page.getByRole("button", { name: "Claude Code" }).click();
  const steps = page.getByRole("dialog", { name: "Connect Claude Code" });
  await expect(steps).toContainText("claude mcp add");
  await steps.getByRole("button", { name: "Done" }).click();
  expect(refusals).toEqual([]);

  await page.getByRole("link", { name: "Sign in" }).first().click();
  await signInWithGoogle(page, alice);
  await expect(page).toHaveURL(/\/org\//);
});

test("a visitor votes on a page in the box, and someone else's vote follows", async ({ page }) => {
  await page.goto(appUrl.href);
  await page.getByRole("button", { name: "Offsite", exact: true }).click();
  const offsite = page.getByRole("region", { name: "Offsite" });
  await expect(offsite).toContainText("Maya, in Claude");

  await offsite.getByRole("button", { name: "Berlin" }).click();
  await expect(offsite.getByRole("button", { name: "Berlin" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(offsite.getByRole("button", { name: "Goa" })).toContainText("2 votes");
});

test("search engines and agents find the public pages", async ({ page, request }) => {
  const connectUrl = new URL("/docs/how-to/connect", appUrl).href;

  const robots = await request.get("/robots.txt");
  const sitemapUrl = /^Sitemap: (.+)$/m.exec(await robots.text())?.[1] ?? "";
  const sitemap = await (await request.get(sitemapUrl)).text();
  expect(sitemap).toContain(`<loc>${appUrl.href}</loc>`);
  expect(sitemap).toContain(`<loc>${connectUrl}</loc>`);
  expect(sitemap).not.toContain("/docs/how-to/spaces");

  const llmsTxt = await (await request.get("/llms.txt")).text();
  expect(llmsTxt).toContain(new URL("/mcp", appUrl).href);
  expect(llmsTxt).toContain(`(${connectUrl}.md)`);

  const home = await request.get("/", { headers: { accept: "text/markdown" } });
  expect(home.headers()["content-type"]).toBe("text/markdown; charset=utf-8");
  expect(home.headers()["vary"]).toMatch(/\baccept\b(?!-)/i);
  expect(await home.text()).toBe(llmsTxt);

  const markdownFile = await request.get(`${connectUrl}.md`);
  const negotiated = await request.get(`${connectUrl}/`, { headers: { accept: "text/markdown" } });
  for (const markdown of [markdownFile, negotiated]) {
    expect(markdown.headers()["link"]).toBe(`<${connectUrl}>; rel="canonical"`);
  }

  const response = await page.goto(`${connectUrl}/?from=search`);
  expect(response?.headers()["x-robots-tag"]).toBeUndefined();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", connectUrl);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /\S/);
});

test("the docs and the home page link to each other", async ({ page }) => {
  await page.goto(appUrl.href);
  await page.getByRole("link", { name: "Self-host" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Self-hosted AI apps and pages for teams" }),
  ).toBeVisible();
  // Until the stylesheets hide the phone layout's breadcrumb, `crumbs` matches both.
  await page.waitForLoadState();

  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await crumbs.getByRole("link", { name: "Docs" }).click();
  await expect(page).toHaveURL(new URL("/docs", appUrl).href);
  await crumbs.getByRole("link").first().click();
  await expect(page.getByRole("link", { name: "Get started" })).toBeVisible();
});
