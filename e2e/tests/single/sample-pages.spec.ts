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

test("on the offsite page, each person has one vote, and the leading place is shown", async ({
  page,
  browser,
  mcp,
  share,
}) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob)]);
  const diorama = await publishSample(owner, "team-offsite");
  await share(diorama.id, { people: { [bob]: "viewer" } });
  await using viewerContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const viewerPage = await viewerContext.newPage();
  await Promise.all([
    openSignedIn(page, diorama.url, alice),
    openSignedIn(viewerPage, diorama.url, bob),
  ]);
  const alices = page.frameLocator("#page");
  const bobs = viewerPage.frameLocator("#page");

  await expect(alices.getByText("No votes yet")).toBeVisible();
  await alices.getByRole("radio", { name: /^Goa/ }).check();
  await expect(bobs.getByText("Goa leads with 1 vote")).toBeVisible();
  await expect(bobs.getByRole("img", { name: "Illustration of Goa" })).toBeVisible();
  await expect(bobs.locator("#picture .shown svg")).toBeVisible();
  await expect(bobs.getByText("Walk around Fontainhas")).toBeVisible();
  await expect(bobs.getByRole("radio", { name: /1 vote: Alice$/ })).not.toBeChecked();

  await bobs.getByRole("radio", { name: /^Goa/ }).check();
  await expect(alices.getByText("Goa leads with 2 votes")).toBeVisible();

  await bobs.getByRole("radio", { name: /^Berlin/ }).check();
  await expect(alices.getByText("Berlin and Goa are level")).toBeVisible();
  await expect(bobs.getByRole("heading", { name: "Our weekend in Berlin" })).toBeVisible();
  await expect(alices.getByRole("heading", { name: "Our weekend in Goa" })).toBeVisible();

  for (const key of ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowDown"]) {
    // oxlint-disable-next-line no-await-in-loop -- one person's quick key presses
    await bobs.getByRole("radio", { checked: true }).press(key);
  }
  await expect(bobs.getByText("You voted for New York.")).toBeVisible();
  await expect(alices.getByRole("radio", { name: /^New York.*1 vote: Bob$/ })).toBeVisible();
  await expect(alices.getByText("Goa and New York are level")).toBeVisible();

  await alices.getByRole("button", { name: "Withdraw my vote" }).click();
  await expect(alices.getByText("New York leads with 1 vote")).toBeVisible();
  await expect(alices.getByRole("radio", { checked: true })).toHaveCount(0);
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

test("trip expenses work out who pays whom, for everyone who has the page open", async ({
  page,
  browser,
  mcp,
  share,
}) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob)]);
  const diorama = await publishSample(owner, "trip-expenses");
  await share(diorama.id, { people: { [bob]: "viewer" } });
  await using viewerContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const viewerPage = await viewerContext.newPage();
  await Promise.all([
    openSignedIn(page, diorama.url, alice),
    openSignedIn(viewerPage, diorama.url, bob),
  ]);
  const owned = page.frameLocator("#page");
  const viewed = viewerPage.frameLocator("#page");
  const payment = (text: string) => viewed.getByRole("listitem").filter({ hasText: text });

  await expect(payment("Maya pays Jo")).toContainText("€24.00");
  await expect(payment("Maya pays Zoe")).toContainText("€18.00");
  await expect(viewed.getByRole("button")).toHaveCount(0);

  await owned.getByLabel("What for?").fill("Museum");
  await owned.getByLabel("Amount in euros").fill("63.01");
  await owned.getByLabel("Paid by").selectOption("Maya");
  await owned.getByRole("button", { name: "Add expense" }).click();
  await expect(viewed.getByText("€603.01 in all")).toBeVisible();
  await expect(payment("Zoe pays Jo")).toContainText("€3.00");
  await expect(payment("Zoe pays Maya")).toHaveCount(0);

  await owned.getByRole("button", { name: "Remove Museum" }).press("Enter");
  await expect(payment("Maya pays Jo")).toContainText("€24.00");
  await expect(owned.getByRole("heading", { name: "Receipt" })).toBeFocused();
});

test("the word ladder takes one changed letter at a time, and shares today's results", async ({
  page,
  mcp,
}) => {
  await page.clock.setFixedTime("2026-06-12T12:00:00");
  const diorama = await publishSample(await mcp(alice), "word-ladder");
  await openSignedIn(page, diorama.url, alice);
  const game = page.frameLocator("#page");
  const climbTo = async (word: string) => {
    await game.getByLabel("Next word").fill(word);
    await game.getByRole("button", { name: "Climb", exact: true }).click();
  };

  await expect(game.getByText("Climb from COLD to WARM")).toBeVisible();
  await climbTo("warm");
  await expect(game.getByText("Change exactly one letter of COLD.")).toBeVisible();
  await climbTo("colx");
  await expect(game.getByText("COLX isn’t in the word list.")).toBeVisible();
  for (const word of ["cord", "card", "ward", "warm"]) {
    // oxlint-disable-next-line no-await-in-loop -- each word follows the one before
    await climbTo(word);
  }
  await expect(game.getByText("You made it in 4 steps, the fewest possible!")).toBeVisible();
  await expect(game.getByRole("listitem").filter({ hasText: "You" })).toContainText("4 steps");
});
