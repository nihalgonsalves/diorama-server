import {
  dioramaWithFilesSchema,
  browserLinkOutputSchema,
  editDraftOutputSchema,
  startDraftOutputSchema,
} from "@diorama-server/server/shared/diorama-tools";

import { alice, bob, expect, test } from "../../src/fixtures.ts";
import { callTool, publishFiles } from "../../src/mcp.ts";
import { openSignedIn, signInAtIdentityProvider } from "../../src/sign-in.ts";

const pageSaying = (text: string) => `<!doctype html>
<title>Draft</title>
<h1>${text}</h1>
<p id="note">…</p>
<script type="module">
  const db = await diorama.use("data");
  document.getElementById("note").textContent = db === null ? "no data" : "data";
</script>`;

const dataRules = JSON.stringify({
  version: 1,
  data: { rules: [{ path: "notes", read: "viewer", write: "viewer" }] },
});

test("an author previews a draft until it is published, and nobody else can", async ({
  page,
  browser,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publishFiles(client, {
    "index.html": pageSaying("Published"),
    "diorama.json": dataRules,
  });
  const draft = await callTool(client, startDraftOutputSchema, "start_draft", {
    diorama_id: diorama.id,
  });
  const edit = async (text: string) =>
    callTool(client, editDraftOutputSchema, "edit_draft", {
      draft_id: draft.draft_id,
      files: [{ path: "index.html", content: pageSaying(text) }],
    });
  await edit("First draft");

  await openSignedIn(page, draft.preview_url, alice);
  await expect(page.getByRole("heading")).toHaveText("First draft");
  await expect(page.locator("#note")).toHaveText("no data");

  await edit("Second draft");
  await page.reload();
  await expect(page.getByRole("heading")).toHaveText("Second draft");

  await using bobsContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const bobsPage = await bobsContext.newPage();
  await bobsPage.goto(draft.preview_url);
  await signInAtIdentityProvider(bobsPage, bob);
  await bobsPage.waitForURL((url) => url.pathname.startsWith("/open/"));
  await expect(bobsPage.locator("body")).toHaveText("404 Not Found");

  await callTool(client, dioramaWithFilesSchema, "publish_draft", { draft_id: draft.draft_id });
  await page.reload();
  await expect(page.locator("body")).toHaveText("404 Not Found");
});

test("an agent's browser opens a new diorama's draft through its link", async ({
  browser,
  mcp,
}) => {
  const client = await mcp(alice);
  const { draft_id, preview_url } = await callTool(
    client,
    startDraftOutputSchema,
    "start_draft",
    {},
  );
  await callTool(client, editDraftOutputSchema, "edit_draft", {
    draft_id,
    files: [{ path: "index.html", content: pageSaying("Not published") }],
  });
  const link = await callTool(client, browserLinkOutputSchema, "browser_link", { draft_id });

  await using agentContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const agentPage = await agentContext.newPage();
  await agentPage.goto(link.url);
  await expect(agentPage.getByRole("heading")).toHaveText("Not published");
  await expect(agentPage.locator("#note")).toHaveText("no data");
  expect(agentPage.url()).toBe(preview_url);
});
