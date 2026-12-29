import { alice, bob, expect, test } from "../../src/fixtures.ts";
import { publishNextSampleVersion, publishSample } from "../../src/sample-pages.ts";
import { openSignedIn } from "../../src/sign-in.ts";

for (const slug of ["content-origin", "assets"]) {
  test(`the ${slug} sample page passes all its checks in the shell`, async ({ page, mcp }) => {
    const diorama = await publishSample(await mcp(alice), slug);
    await openSignedIn(page, diorama.url, alice);

    await expect(page.frameLocator("#page").getByText(/All \d+ checks pass\./)).toBeVisible();
  });
}

test("on the task board, a viewer follows the changes that the owner makes", async ({
  page,
  browser,
  mcp,
  share,
}) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob)]);
  const diorama = await publishSample(owner, "task-board");
  await share(diorama.id, { people: { [bob]: "viewer" } });
  await using viewerContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const viewerPage = await viewerContext.newPage();
  await Promise.all([
    openSignedIn(page, diorama.url, alice),
    openSignedIn(viewerPage, diorama.url, bob),
  ]);
  const owned = page.frameLocator("#page");
  const viewed = viewerPage.frameLocator("#page");
  const column = (scope: typeof owned, name: string) => scope.getByRole("region", { name });

  await expect(viewed.getByText("You can follow this board.")).toBeVisible();
  await expect(column(viewed, "To do").getByRole("listitem")).toHaveCount(2);
  await expect(viewed.getByRole("combobox")).toHaveCount(0);
  await expect(viewed.getByRole("button")).toHaveCount(0);

  await owned.getByLabel("New task").fill("Order ice");
  await owned.getByRole("button", { name: "Add" }).click();
  await expect(column(viewed, "To do")).toContainText("Order ice");

  await owned.getByLabel("Assignee of Order ice").selectOption({ label: "Alice" });
  await owned.getByLabel("Status of Order ice").selectOption("Doing");
  await expect(
    column(viewed, "Doing").getByRole("listitem").filter({ hasText: "Order ice" }),
  ).toContainText("Alice");

  await owned.getByLabel("Status of Order ice").selectOption("Done");
  await owned.getByRole("button", { name: "Clear done tasks" }).click();
  await expect(column(viewed, "Done")).toContainText("No tasks");
  await expect(column(viewed, "Doing").getByRole("listitem")).toHaveCount(2);
});

test("in the poll, each person has one vote, which they can change and withdraw", async ({
  page,
  browser,
  mcp,
  share,
}) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob)]);
  const diorama = await publishSample(owner, "poll");
  await share(diorama.id, { people: { [bob]: "viewer" } });
  await using viewerContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const viewerPage = await viewerContext.newPage();
  await Promise.all([
    openSignedIn(page, diorama.url, alice),
    openSignedIn(viewerPage, diorama.url, bob),
  ]);
  const alices = page.frameLocator("#page");
  const bobs = viewerPage.frameLocator("#page");

  await alices.getByRole("radio", { name: /^Ramen/ }).check();
  await expect(bobs.getByRole("radio", { name: "Ramen 1 Alice" })).not.toBeChecked();
  await bobs.getByRole("radio", { name: /^Ramen/ }).check();
  await expect(alices.getByText("2 votes so far")).toBeVisible();

  await bobs.getByRole("radio", { name: /^Tacos/ }).check();
  await expect(alices.getByRole("radio", { name: "Tacos 1 Bob" })).toBeVisible();
  await expect(alices.getByRole("radio", { name: "Ramen 1 You" })).toBeChecked();

  for (const key of ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown"]) {
    // oxlint-disable-next-line no-await-in-loop -- one person's quick key presses
    await bobs.getByRole("radio", { checked: true }).press(key);
  }
  await expect(alices.getByRole("radio", { name: "Tacos 1 Bob" })).toBeVisible();
  await expect(bobs.getByText("You voted for Tacos.")).toBeVisible();

  await bobs.getByRole("button", { name: "Withdraw my vote" }).click();
  await expect(alices.getByText("1 vote so far")).toBeVisible();
  await expect(bobs.getByRole("radio", { checked: true })).toHaveCount(0);
});

test("the report draws its chart from its table, which the next version changes", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publishSample(client, "quarterly-report");
  await openSignedIn(page, diorama.url, alice);
  const report = page.frameLocator("#page");

  await expect(report.getByRole("img", { name: "Q3 2026: 412" })).toBeVisible();
  await publishNextSampleVersion(client, "quarterly-report", diorama.id, 1);
  await expect(report.getByRole("img", { name: "Q3 2026: 418" })).toBeVisible();
  await expect(report.getByRole("heading", { name: "Airport" })).toBeVisible();
});
