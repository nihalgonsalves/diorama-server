import { adminPath } from "@diorama-server/core/orgs/org-paths";
import {
  submitFeedbackOutputSchema,
  submitViewFeedbackOutputSchema,
} from "@diorama-server/server/shared/feedback";
import type { Page } from "@playwright/test";

import { alice, bob, carol, expect, test } from "../../src/fixtures.ts";
import { callTool, connectMcp } from "../../src/mcp.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { startCreatingSpace } from "../../src/spaces.ts";
import { appUrl, homeUrl, orgSlug } from "../../src/stack.ts";

const adminUrl = new URL(adminPath(orgSlug), appUrl).href;

const openAccountMenu = async (page: Page) => page.getByRole("button", { name: "Account" }).click();

test("an admin creates a space and opens it to themselves, and the log shows it", async ({
  page,
  browser,
}) => {
  // The dialog offers the design group only after one of its members, here Carol, signs in.
  await using carolsContext = await browser.newContext({ ignoreHTTPSErrors: true });
  await openSignedIn(await carolsContext.newPage(), homeUrl, carol);
  const name = `Handbook ${crypto.randomUUID()}`;
  const spaces = page.getByRole("main").getByRole("listitem");
  const space = spaces.filter({ hasText: name });

  await openSignedIn(page, homeUrl, alice);
  await openAccountMenu(page);
  await page.getByRole("link", { name: "Admin" }).click();
  await expect(page).toHaveURL(adminUrl);

  const creating = await startCreatingSpace(page, name);
  await expect(creating.getByRole("radio", { name: "Everyone in Diorama E2E" })).toBeChecked();
  const design = creating.getByRole("radio", { name: "design", exact: true });
  await expect(design).toHaveAccessibleDescription("1 person");
  await design.check();
  await creating.getByRole("button", { name: "Create space" }).click();
  await expect(space).toContainText("design");

  await page.getByRole("button", { name: `Edit ${name}` }).click();
  const editing = page.getByRole("dialog", { name: "Edit space" });
  await expect(editing).not.toContainText("When you save");
  await editing.getByRole("radio", { name: "Everyone in Diorama E2E" }).check();
  await expect(editing).toContainText("Nobody loses access.");
  await expect(editing).toContainText(
    "This gives you access. You aren’t in design, but everyone in Diorama E2E can use the space.",
  );
  await editing.getByRole("button", { name: "Save" }).click();
  await expect(space).toContainText("Everyone in Diorama E2E");

  await page.getByRole("link", { name: "Activity" }).click();
  const entries = page.getByRole("listitem").filter({ hasText: name });
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText(`changed who can use the space ${name}`);
  await expect(entries.first()).toContainText(alice);
  await expect(entries.last()).toContainText(`created the space ${name}`);

  await page.getByRole("link", { name: "Spaces" }).click();
  await expect(page).toHaveURL(adminUrl);
  await expect(space).toBeVisible();
});

test("creating a space again after its answer is lost doesn't make a second one", async ({
  page,
}) => {
  const name = `Handbook ${crypto.randomUUID()}`;
  await openSignedIn(page, adminUrl, alice);
  await page.getByRole("button", { name: "New space" }).click();
  const creating = page.getByRole("dialog", { name: "New space" });
  await creating.getByRole("textbox", { name: "Name" }).fill(name);
  await page.route(
    "**/api/orgs/*/spaces",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await creating.getByRole("button", { name: "Create space" }).click();
  await expect(creating.getByRole("alert")).toContainText("The space couldn’t be created.");

  await creating.getByRole("button", { name: "Create space" }).click();
  await expect(creating).toBeHidden();
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: name })).toHaveCount(
    1,
  );
});

test("an admin reads what an app reported, and deletes it", async ({ page, browser }) => {
  const note = "It started today";
  const { client } = await connectMcp(browser, bob, { formAnswer: { note } });
  const summary = `Opening a page failed <b>twice</b> ${crypto.randomUUID()}`;
  const details = "It was the page about tea";
  const sent = await callTool(client, submitFeedbackOutputSchema, "submit_server_feedback", {
    kind: "broken",
    summary,
    impact: "worked-around",
    tool: "open_diorama",
    personal_details: details,
  });
  await client.close();
  expect(sent.status).toBe("sent-with-details");

  await openSignedIn(page, adminUrl, alice);
  await page.getByRole("link", { name: "Feedback" }).click();
  const report = page.getByRole("main").getByRole("listitem").filter({ hasText: summary });
  await expect(report).toContainText("Broken");
  await expect(report).toContainText("Personal details");
  await expect(report.getByText(details)).toBeHidden();
  await report.getByText(summary).click();
  await expect(report.getByText(details)).toBeVisible();
  await expect(report).toContainText(`Written by the agent${details}`);
  await expect(report).toContainText(note);
  await expect(report).toContainText("open_diorama");
  await expect(report).toContainText("Worked around");
  await expect(report).toContainText(bob);

  await report.getByRole("button", { name: "Delete…" }).click();
  const confirming = page.getByRole("alertdialog", { name: "Delete this report permanently?" });
  await confirming.getByRole("button", { name: "Delete permanently" }).click();
  await expect(confirming).toBeHidden();
  await expect(report).toBeHidden();
  await page.reload();
  await expect(page.getByText("What agents and people reported about")).toBeVisible();
  await expect(report).toBeHidden();
});

test("an admin reads reports from views, and filters by who sent them", async ({
  page,
  browser,
}) => {
  const { client } = await connectMcp(browser, bob);
  const id = crypto.randomUUID();
  const note = `It stayed <b>blank</b> ${id}`;
  const summary = `A tool failed ${id}`;
  await callTool(client, submitViewFeedbackOutputSchema, "view_feedback_submit", {
    view_error: "page-not-shown",
    note,
    diagnostics: {
      host_name: "Chat\u200B app",
      host_version: "1.2.3",
      host_capabilities: ["openLinks"],
      display_mode: "fullscreen",
      theme: "dark",
      view_width: 600,
      view_height: 400,
      user_agent: "Mozilla/5.0 (e2e)",
      framed_in: ["https://claudemcpcontent.com", "https://claude.ai"],
    },
  });
  await callTool(client, submitFeedbackOutputSchema, "submit_server_feedback", {
    kind: "broken",
    summary,
    impact: "minor",
  });
  await client.close();

  await openSignedIn(page, `${adminUrl}/feedback`, alice);
  const reports = page.getByRole("main").getByRole("listitem");
  const fromView = reports.filter({ hasText: note });
  const fromAgent = reports.filter({ hasText: summary });
  await expect(fromView).toContainText("View problem");
  await expect(fromAgent).toBeVisible();
  await expect(fromView.getByText(note)).toBeHidden();
  await fromView.getByText("The page didn’t show up in time.").click();
  await expect(fromView.getByText(note)).toBeVisible();
  await expect(fromView).toContainText("page-not-shown");
  await expect(fromView).toContainText("1.2.3");
  await expect(fromView).toContainText("Full screen");
  await expect(fromView).toContainText("https://claude.ai");

  const filters = page.getByRole("navigation", { name: "Reports" });
  await filters.getByRole("link", { name: "From views" }).click();
  await expect(fromAgent).toBeHidden();
  await expect(fromView).toBeAttached();
  await page.reload();
  await expect(filters.getByRole("link", { name: "From views" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(fromAgent).toBeHidden();
  await filters.getByRole("link", { name: "From agents" }).click();
  await expect(fromView).toBeHidden();
  await expect(fromAgent).toBeVisible();
  await page.goto(`${adminUrl}/feedback?from=views&page=2`);
  await expect(filters.getByRole("link", { name: "From views" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(fromAgent).toBeHidden();
});

test("somebody who isn't an admin finds no admin page", async ({ page }) => {
  await openSignedIn(page, homeUrl, bob);
  await openAccountMenu(page);
  await expect(page.getByRole("link", { name: "Account" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Admin" })).toBeHidden();

  const answerAt = async (url: string) => {
    const response = await page.goto(url);
    return { status: response?.status(), text: await page.getByRole("main").textContent() };
  };
  const missing = await answerAt(`${homeUrl}/missing`);
  expect(missing.status).toBe(404);
  expect(await answerAt(adminUrl)).toStrictEqual(missing);
  expect(await answerAt(`${adminUrl}/activity`)).toStrictEqual(missing);
  expect(await answerAt(`${adminUrl}/activity?page=none`)).toStrictEqual(missing);
  expect(await answerAt(`${adminUrl}/feedback`)).toStrictEqual(missing);
  expect(await answerAt(`${adminUrl}/feedback?page=none`)).toStrictEqual(missing);
});
