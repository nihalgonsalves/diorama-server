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

  await offsite.getByRole("button", { name: "Lisbon" }).click();
  await expect(offsite.getByRole("button", { name: "Lisbon" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(offsite.getByRole("button", { name: "Copenhagen" })).toContainText("2 votes");
});
