import { z } from "zod";

import { alice, expect, test } from "../../src/fixtures.ts";
import { showInHost } from "../../src/host.ts";
import { callTool, publish } from "../../src/mcp.ts";
import { publishSample } from "../../src/sample-pages.ts";
import { openSignedIn } from "../../src/sign-in.ts";

test("a page in the shell and in a chat see each other's writes, and a stale write is refused", async ({
  page,
  browser,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publishSample(client, "page-data");

  const { diorama: inChat } = await showInHost(page, client, {
    toolName: "open_diorama",
    args: { diorama_id: diorama.id },
  });

  await using shellContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const shellPage = await shellContext.newPage();
  await openSignedIn(shellPage, diorama.url, alice);
  const inShell = shellPage.frameLocator("#page");
  const noteIn = (scope: typeof inShell) => scope.getByRole("blockquote");

  await expect(noteIn(inShell)).toHaveText("A note that was there before anyone opened the page.");
  await expect(noteIn(inChat)).toHaveText("A note that was there before anyone opened the page.");

  await inShell.getByLabel("Note").fill("from the shell");
  await inShell.getByRole("button", { name: "Save", exact: true }).click();
  await expect(inShell.getByText("Saved.")).toBeVisible();
  await expect(noteIn(inChat)).toHaveText("from the shell");
  await expect(noteIn(inShell)).toHaveText("from the shell");
  const savedAt = await inShell.getByRole("time").getAttribute("datetime");
  expect(savedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  await expect(inChat.getByRole("time")).toHaveAttribute("datetime", savedAt ?? "");

  await expect(inShell.getByText(/^Last saved: .* by Alice$/)).toBeVisible();
  await expect(inChat.getByText(/^Last saved: .* by Alice$/)).toBeVisible();

  await inChat.getByLabel("Note").fill("from the chat");
  await inChat.getByRole("button", { name: "Save over the first version seen" }).click();
  await expect(inChat.getByText("Not saved: conflict.")).toBeVisible();
  await expect(noteIn(inShell)).toHaveText("from the shell");

  await inChat.getByRole("button", { name: "Save", exact: true }).click();
  await expect(inChat.getByText("Saved.")).toBeVisible();
  await expect(noteIn(inShell)).toHaveText("from the chat");
});

test("an agent queries the data that a page shows", async ({ mcp }) => {
  const client = await mcp(alice);
  const { id } = await publishSample(client, "page-data");
  const queriedSchema = z.object({ documents: z.array(z.object({ path: z.string() })) });
  const queried = await callTool(client, queriedSchema, "query_data", {
    diorama_id: id,
    collection: "notes",
    orderBy: [{ field: "$updatedAt", direction: "desc" }],
  });
  expect(queried.documents).toHaveLength(1);
});

test("the data rules and limits refuse what they should", async ({ page, mcp }) => {
  const diorama = await publishSample(await mcp(alice), "page-data");
  await openSignedIn(page, diorama.url, alice);

  await expect(page.frameLocator("#page").getByText(/All \d+ checks pass\./)).toBeVisible();
});

test("a live query whose reads keep failing tells the page, and stops", async ({ page, mcp }) => {
  const diorama = await publish(
    await mcp(alice),
    `<!doctype html>
<p id="state">Waiting</p>
<script type="module">
  const db = await diorama.use("data");
  db.collection("notes").onSnapshot(
    () => {},
    (error) => { document.getElementById("state").textContent = "Stopped: " + error.code; },
  );
</script>`,
  );
  let watches = 0;
  await page.route("**/_diorama/data/v1/watch?**", async (route) => {
    watches += 1;
    await route.fulfill({
      contentType: "text/event-stream",
      body: 'retry: 1\nevent: read-failed\ndata: "unavailable"\n\n',
    });
  });
  await openSignedIn(page, diorama.url, alice);

  await expect(page.frameLocator("#page").getByText("Stopped: unavailable")).toBeVisible();
  expect(watches).toBe(3);
});

test("a page can ask for page data again after a failure, and gets null for unknown capabilities", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(
    await mcp(alice),
    `<!doctype html>
<output></output>
<script type="module">
  const failed = await diorama.use("data").catch((error) => error.code);
  const db = await diorama.use("data");
  const unknown = [await diorama.use("not-a-capability"), await diorama.use("toString")];
  document.querySelector("output").textContent = [failed, db.user.role, ...unknown.map(String)].join(", ");
</script>`,
  );
  const sendsPerRead = 2;
  let requests = 0;
  await page.route("**/_diorama/data/v1/me", async (route) => {
    requests += 1;
    await (requests <= sendsPerRead ? route.abort() : route.continue());
  });
  await openSignedIn(page, diorama.url, alice);

  await expect(
    page.frameLocator("#page").getByText("unavailable, owner, null, null"),
  ).toBeVisible();
});
