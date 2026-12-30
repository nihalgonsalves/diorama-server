import { typeId } from "@diorama-server/core/type-ids";
import { publishedSchema } from "@diorama-server/server/shared/diorama-tools";

import { alice, expect, test } from "../../src/fixtures.ts";
import { showInHost } from "../../src/host.ts";
import { callTool, publish, publishVersion } from "../../src/mcp.ts";
import { guardedPage, pageWithLink } from "../../src/pages.ts";
import { expectTextInReplacedFrame } from "../../src/replaced-frame.ts";
import { publishNextSampleVersion, publishSample } from "../../src/sample-pages.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { versionUrl } from "../../src/stack.ts";

test("the shell moves to each new version in turn, staying on the page it shows", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = (
    await callTool(client, publishedSchema, "create_diorama", {
      content: '<!doctype html><h1>Home</h1><a href="about.html">About</a>',
      files: [{ path: "about.html", content: "<!doctype html><h1>About v1</h1>" }],
    })
  ).diorama;
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  await frame.getByRole("link", { name: "About" }).click();
  await expect(frame.getByRole("heading")).toHaveText("About v1");

  let base = diorama;
  for (const version of ["About v2", "About v3"]) {
    // oxlint-disable-next-line no-await-in-loop -- one publish after another
    ({ diorama: base } = await callTool(client, publishedSchema, "edit_diorama", {
      diorama_id: diorama.id,
      base_version_id: base.current_version.id,
      files: [{ path: "about.html", content: `<!doctype html><h1>${version}</h1>` }],
    }));
    // oxlint-disable-next-line no-await-in-loop -- one publish after another
    await expect(frame.getByRole("heading")).toHaveText(version);
  }
  expect(new URL(page.url()).pathname).toBe(new URL(diorama.url).pathname);
  await expect(page.getByText("is available")).toBeHidden();
});

test("a new version that can't be loaded is offered, and the page stays", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const diorama = await publish(client, "<h1>First</h1>");
  await openSignedIn(page, diorama.url, alice);
  const heading = page.frameLocator("#page").getByRole("heading");
  await expect(heading).toHaveText("First");

  await page.route("**/RSC/**", async (route) => route.abort());
  await publishVersion(client, diorama, "<h1>Second</h1>");
  await expect(page.getByText("Version 2 is available.")).toBeVisible();
  await expect(heading).toHaveText("First");

  const showLatest = page.getByRole("button", { name: "Show latest" });
  await showLatest.click();
  await expect(page.getByRole("region", { name: "Notifications" })).toContainText(
    "The new version couldn't be loaded. Try again.",
  );
  await expect(heading).toHaveText("First");

  await page.unroute("**/RSC/**");
  await showLatest.click();
  await expect(heading).toHaveText("Second");
  await expect(page.getByText("is available")).toBeHidden();
});

test("a page keeping unsaved input by preventDefault is offered the new version instead", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publishSample(client, "versions");
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  const heading = frame.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Version 1");
  await frame.getByLabel("Draft").fill("unsaved");

  await publishNextSampleVersion(client, "versions", diorama.id, 1);

  await expect(page.getByText("Version 2 is available.")).toBeVisible();
  await expect(heading).toHaveText("Version 1");
  await expect(frame.getByLabel("Draft")).toHaveValue("unsaved");
  await page.getByRole("button", { name: "Show latest" }).click();
  await expect(heading).toHaveText("Version 2");
  await expect(frame.getByLabel("Draft")).toHaveValue("");
});

test("a page keeping unsaved input by its handler's return value is offered the new version instead", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publish(client, guardedPage("First", "returned"));
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  await frame.getByLabel("Draft").fill("unsaved");

  await publishVersion(client, diorama, guardedPage("Second", "returned"));

  await expect(page.getByText("Version 2 is available.")).toBeVisible();
  await expect(frame.getByRole("heading")).toHaveText("First");
  await expect(frame.getByLabel("Draft")).toHaveValue("unsaved");
  await page.getByRole("button", { name: "Show latest" }).click();
  await expect(frame.getByRole("heading")).toHaveText("Second");
});

test("a version's URL offers new versions without moving", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const first = await publish(client, pageWithLink("First"));
  await openSignedIn(page, versionUrl(first), alice);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading")).toHaveText("First");

  await publishVersion(client, first, pageWithLink("Second"));

  await expect(page.getByText("Version 2 is available.")).toBeVisible();
  await expect(frame.getByRole("heading")).toHaveText("First");
  await page.getByRole("button", { name: "Show latest" }).click();
  await expect(frame.getByRole("heading")).toHaveText("Second");
  expect(new URL(page.url()).pathname).toBe(new URL(first.url).pathname);
});

test("a publish shows a card for its version, which opens its page", async ({ page, mcp }) => {
  const { view, diorama, toolCalls } = await showInHost(page, await mcp(alice), {
    toolName: "create_diorama",
    args: { content: "<!doctype html><title>Carded</title><h1>Hello</h1>" },
    keepCard: true,
  });

  const card = view.getByRole("article", { name: "Carded" });
  await expect(card.getByText("Version 1")).toBeVisible();
  expect(toolCalls).toEqual([]);

  await card.getByRole("button", { name: "Show", exact: true }).click();
  await expect(diorama.getByRole("heading", { name: "Hello" })).toBeVisible();
});

test("a view opened by open_diorama moves to new versions", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const first = await publish(client, "<h1>First</h1>");
  const { view, diorama } = await showInHost(page, client, {
    toolName: "open_diorama",
    args: { diorama_id: first.id },
  });
  await expect(diorama.getByRole("heading")).toHaveText("First");

  await publishVersion(client, first, "<h1>Second</h1>");

  await expectTextInReplacedFrame(diorama.getByRole("heading"), "Second");
  await expect(view.getByText("is available")).toBeHidden();
});

test("a view moves to a new version after listing the versions fails once", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const first = await publish(client, "<h1>First</h1>");
  let failures = 0;
  const { diorama } = await showInHost(page, client, {
    toolName: "open_diorama",
    args: { diorama_id: first.id },
    rewriteToolCall: (params) => {
      if (params.name !== "view_dioramas_versions" || failures > 0) return params;
      failures += 1;
      return { ...params, arguments: { diorama_id: typeId("dio", crypto.randomUUID()) } };
    },
  });
  await expect(diorama.getByRole("heading")).toHaveText("First");

  await publishVersion(client, first, "<h1>Second</h1>");

  await expectTextInReplacedFrame(diorama.getByRole("heading"), "Second");
  expect(failures).toBe(1);
});

test("a view whose page keeps unsaved input offers the new version instead", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const first = await publishSample(client, "versions");
  const { view, diorama } = await showInHost(page, client, {
    toolName: "open_diorama",
    args: { diorama_id: first.id },
  });
  const heading = diorama.getByRole("heading", { level: 1 });
  await diorama.getByLabel("Draft").fill("unsaved");

  await publishNextSampleVersion(client, "versions", first.id, 1);

  await expect(view.getByText("Version 2 is available.")).toBeVisible();
  await expect(heading).toHaveText("Version 1");
  await expect(diorama.getByLabel("Draft")).toHaveValue("unsaved");
  await view.getByRole("button", { name: "Show latest" }).click();
  await expectTextInReplacedFrame(heading, "Version 2");
});

test("a view of a publish's version offers newer ones", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const args = { content: "<h1>First</h1>" };
  const created = await client.callTool({ name: "create_diorama", arguments: args });
  const { view, diorama } = await showInHost(page, client, {
    toolName: "create_diorama",
    args,
    toolResult: created,
  });
  await expect(diorama.getByRole("heading")).toHaveText("First");

  await publishVersion(
    client,
    publishedSchema.parse(created.structuredContent).diorama,
    "<h1>Second</h1>",
  );

  await expect(view.getByText("Version 2 is available.")).toBeVisible();
  await expect(diorama.getByRole("heading")).toHaveText("First");
  await view.getByRole("button", { name: "Show latest" }).click();
  await expectTextInReplacedFrame(diorama.getByRole("heading"), "Second");
});
