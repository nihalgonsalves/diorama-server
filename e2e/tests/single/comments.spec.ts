import { typeId } from "@diorama-server/core/type-ids";
import { commentIdSchema, commentListSchema } from "@diorama-server/server/shared/comments";
import { publishedSchema } from "@diorama-server/server/shared/diorama-tools";
import type { Client } from "@modelcontextprotocol/client";
import type { FrameLocator, Locator, Page } from "@playwright/test";
import { z } from "zod";

import { alice, bob, carol, expect, test } from "../../src/fixtures.ts";
import { showInHost } from "../../src/host.ts";
import { callTool, publish, publishVersion } from "../../src/mcp.ts";
import { openSignedIn, signInAtIdentityProvider } from "../../src/sign-in.ts";

const reportPage = `<!doctype html>
<h1>Quarterly report</h1>
<p id="summary">Revenue grew strongly in the third quarter of the year.</p>
<button type="button" id="act">Act</button>
<p id="acted"></p>
<script>
  document.getElementById("act").addEventListener("click", () => {
    document.getElementById("acted").textContent = "acted";
  });
</script>`;

const dragAcross = async (page: Page, target: Locator) => {
  const box = await target.boundingBox();
  if (!box) throw new Error("Nothing to select");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 4, y, { steps: 5 });
  await page.mouse.move(box.x + box.width / 2, y, { steps: 5 });
  await page.mouse.up();
};

const commentOn = async (
  ui: Page | FrameLocator,
  pick: () => Promise<void>,
  body: string,
  { sendToModel = false }: { sendToModel?: boolean } = {},
) => {
  await ui
    .getByRole("toolbar", { name: "Comments" })
    .getByRole("button", { name: "Comment", exact: true })
    .click();
  await pick();
  const composer = ui.getByRole("form", { name: "New comment" });
  await expect(composer).toBeVisible();
  await composer.getByRole("textbox", { name: "Comment" }).fill(body);
  if (sendToModel) await composer.getByRole("checkbox", { name: "Send to the agent" }).check();
  await composer.getByRole("button", { name: "Comment" }).click();
  await expect(composer).toBeHidden();
  return composer;
};

test("in the shell, a viewer comments on an element and on text, and sees numbered markers", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publish(client, reportPage, "Report");
  await page.goto(diorama.url);
  await signInAtIdentityProvider(page, alice);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading", { name: "Quarterly report" })).toBeVisible();

  await commentOn(
    page,
    async () => {
      await frame.getByRole("heading", { name: "Quarterly report" }).click();
      await expect(page.getByRole("form", { name: "New comment" })).toContainText(
        'h1 "Quarterly report"',
      );
    },
    "Which year?",
  );
  await expect(page.getByRole("button", { name: /^Comment 1:/ })).toBeFocused();
  await commentOn(
    page,
    async () => {
      await dragAcross(page, frame.locator("#summary"));
    },
    "Say how much.",
  );

  await expect(
    page.getByRole("button", { name: /^Comment 1: h1 "Quarterly report"/ }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Comment 2: "Revenue/ })).toBeVisible();

  const listed = await callTool(client, commentListSchema, "list_comments", {
    diorama_id: diorama.id,
  });
  expect(listed.threads.map((thread) => [thread.body, thread.anchor?.kind])).toEqual([
    ["Which year?", "element"],
    ["Say how much.", "text"],
  ]);
  const textAnchor = listed.threads[1]?.anchor;
  expect(textAnchor?.kind === "text" && textAnchor.quote?.exact).toMatch(/^Revenue gr/);

  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await frame.getByRole("button", { name: "Act" }).click();
  await expect(page.getByRole("form", { name: "New comment" })).toContainText('button#act "Act"');
  await expect(frame.locator("#acted")).toHaveText("");
  await page
    .getByRole("form", { name: "New comment" })
    .getByRole("button", { name: "Cancel" })
    .click();
  await frame.getByRole("button", { name: "Act" }).click();
  await expect(frame.locator("#acted")).toHaveText("acted");

  await page.reload();
  await page.getByRole("button", { name: /^Comment 1:/ }).click();
  const thread = page.getByRole("dialog", { name: "Comment thread" });
  await expect(thread).toContainText("Which year?");
  await thread.getByRole("textbox", { name: "Reply" }).fill("2026");
  await thread.getByRole("button", { name: "Reply" }).click();
  await expect(thread).toContainText("2026");
  await thread.getByRole("button", { name: "Resolve" }).click();
  await expect(page.getByRole("button", { name: /^Comment 1:/ })).toBeHidden();

  await page.getByRole("button", { name: /^Comments: 1 open/ }).click();
  const list = page.getByRole("dialog", { name: "All comments" });
  await expect(list).not.toContainText("Which year?");
  await list.getByText("Show resolved").click();
  await expect(list.getByRole("checkbox", { name: "Show resolved" })).toBeChecked();
  await expect(list).toContainText("Which year?");
});

const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Not shown");
  return box;
};

const dragBox = async (page: Page, from: Locator, to: Locator) => {
  const start = await boxOf(from);
  const end = await boxOf(to);
  await page.mouse.move(start.x + 4, start.y + 4);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width - 4, end.y + end.height - 4, { steps: 5 });
  await page.mouse.up();
};

const firstGroupParts = async (client: Client, dioramaId: string) => {
  const listed = await callTool(client, commentListSchema, "list_comments", {
    diorama_id: dioramaId,
  });
  const anchor = listed.threads[0]?.anchor;
  return anchor?.kind === "group" ? anchor.parts : [];
};

const plansPage = (features: string, buttons: string) => `<!doctype html>
<h1>Plans</h1>
<p>Our plans start at ten dollars a month.</p>
${features}
${buttons}`;

const features =
  '<p id="features">Every plan includes unlimited projects and priority support from our team.</p>';

test("after edits, markers find what was commented on, say when it changed, and say when it's gone", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const first = await publish(
    client,
    plansPage(features, '<button type="button">Upgrade</button>'),
    "Plans",
  );
  await page.goto(first.url);
  await signInAtIdentityProvider(page, alice);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading", { name: "Plans" })).toBeVisible();

  await commentOn(
    page,
    async () => {
      await dragAcross(page, frame.locator("#features"));
    },
    "Which plans?",
  );
  await commentOn(
    page,
    async () => {
      await frame.getByRole("button", { name: "Upgrade" }).click();
    },
    "Make it stand out.",
  );

  // A word added inside the quote, and a sibling inserted before the button, which moves its selector.
  const second = await publishVersion(
    client,
    first,
    plansPage(
      features.replace("Every plan", "Every paid plan"),
      '<button type="button">Downgrade</button><button type="button">Upgrade</button>',
    ),
  );
  await page.reload();
  await expect(frame.getByRole("button", { name: "Downgrade" })).toBeVisible();
  const textMarker = page.getByRole("button", {
    name: /^Comment 1: "Every plan.* · changed since this comment$/,
  });
  await expect(textMarker).toBeVisible();
  const buttonMarker = page.getByRole("button", { name: 'Comment 2: button "Upgrade"' });
  await expect(buttonMarker).toBeVisible();
  const markerBox = await boxOf(buttonMarker);
  const markerCentre = markerBox.x + markerBox.width / 2;
  const upgradeLeft = (await boxOf(frame.getByRole("button", { name: "Upgrade" }))).x;
  const downgradeLeft = (await boxOf(frame.getByRole("button", { name: "Downgrade" }))).x;
  expect(Math.abs(markerCentre - upgradeLeft)).toBeLessThan(Math.abs(markerCentre - downgradeLeft));

  await textMarker.click();
  await expect(page.getByRole("dialog", { name: "Comment thread" })).toContainText(
    "Originally: “Every plan",
  );
  await page.keyboard.press("Escape");

  await publishVersion(
    client,
    second.diorama,
    plansPage("", '<button type="button">Downgrade</button><button type="button">Upgrade</button>'),
  );
  await page.reload();
  await expect(page.getByRole("button", { name: /^Comment 2:/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Comment 1:/ })).toBeHidden();
  await page.getByRole("button", { name: /^Comments: 2 open/ }).click();
  await expect(page.getByRole("dialog", { name: "All comments" })).toContainText(
    /"Every plan.*not found on this version/,
  );
});

test("a group comment has one marker, and says how many of its parts a later version still has", async ({
  page,
  mcp,
}) => {
  const client = await mcp(bob);
  const upgrade = '<button type="button">Upgrade</button>';
  const first = await publish(client, plansPage(features, upgrade), "Plans");
  const label = '2 elements and 1 text: h1 "Plans", button "Upgrade", "unlimited projects"';
  await callTool(client, commentIdSchema, "view_comments_add", {
    diorama_id: first.id,
    body: "Tie these together.",
    anchor: {
      kind: "group",
      page: "index.html",
      label,
      parts: [
        {
          kind: "element",
          selector: "body > h1:nth-of-type(1)",
          quote: { exact: "Plans", prefix: "", suffix: "" },
        },
        {
          kind: "element",
          selector: "body > button:nth-of-type(1)",
          quote: { exact: "Upgrade", prefix: "", suffix: "" },
        },
        {
          kind: "text",
          quote: { exact: "unlimited projects", prefix: "plan includes ", suffix: " and priority" },
        },
      ],
    },
  });

  await page.goto(first.url);
  await signInAtIdentityProvider(page, bob);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading", { name: "Plans" })).toBeVisible();
  const marker = page.getByRole("button", { name: /^Comment \d+:/ });
  await expect(marker).toHaveCount(1);
  await expect(marker).toHaveAccessibleName(`Comment 1: ${label}`);
  await marker.click();
  await expect(page.getByRole("dialog", { name: "Comment thread" })).toContainText(
    "Tie these together.",
  );
  await page.keyboard.press("Escape");

  await publishVersion(
    client,
    first,
    plansPage(features.replace("unlimited projects", "unlimited project"), ""),
  );
  await page.reload();
  await expect(frame.getByRole("heading", { name: "Plans" })).toBeVisible();
  await expect(marker).toHaveAccessibleName(`Comment 1: ${label} · changed since this comment`);
  await page.getByRole("button", { name: /^Comments: 1 open/ }).click();
  await expect(page.getByRole("dialog", { name: "All comments" })).toContainText("2 of 3 found");
});

test("holding Cmd/Ctrl, a viewer clicks elements and selects text, and letting go comments on them as a group", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publish(
    client,
    plansPage(features, '<button type="button">Upgrade</button>'),
    "Plans",
  );
  await page.goto(diorama.url);
  await signInAtIdentityProvider(page, alice);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading", { name: "Plans" })).toBeVisible();

  const announcement = page.locator("p[aria-live]");
  const composer = page.getByRole("form", { name: "New comment" });
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await page.keyboard.down("ControlOrMeta");
  await frame.getByRole("heading", { name: "Plans" }).click();
  await frame.getByRole("button", { name: "Upgrade" }).click();
  await dragAcross(page, frame.locator("#features"));
  await expect(announcement).toHaveText(/^Added "Every plan.*", 3 selected$/);
  await expect(composer).toBeHidden();
  await page.keyboard.up("ControlOrMeta");

  await expect(composer).toContainText('2 elements and 1 text: h1 "Plans", "Every plan');
  await composer.getByRole("textbox", { name: "Comment" }).fill("Tie these together.");
  await composer.getByRole("button", { name: "Comment" }).click();
  await expect(composer).toBeHidden();

  await page.reload();
  await expect(frame.getByRole("heading", { name: "Plans" })).toBeVisible();
  const marker = page.getByRole("button", { name: /^Comment \d+:/ });
  await expect(marker).toHaveCount(1);
  await expect(marker).toHaveAccessibleName(/^Comment 1: 2 elements and 1 text: h1 "Plans"/);
  expect((await firstGroupParts(client, diorama.id)).map(({ kind }) => kind)).toEqual([
    "element",
    "text",
    "element",
  ]);
});

const cardsPage = `<!doctype html>
<style>
  #cards { display: flex; gap: 24px; padding: 24px; }
  .card { width: 160px; padding: 24px; border: 1px solid; }
</style>
<h1>Plans</h1>
<section id="cards">
  <div class="card" id="basic"><h2>Basic</h2><p>Ten dollars</p></div>
  <div class="card" id="pro"><h2>Pro</h2><p>Twenty dollars</p></div>
  <div class="card" id="team"><h2>Team</h2><p>Forty dollars</p></div>
</section>`;

test("dragging a box from where there's no text picks the cards inside it, not their row", async ({
  page,
  mcp,
}) => {
  const client = await mcp(carol);
  const diorama = await publish(client, cardsPage, "Cards");
  await page.goto(diorama.url);
  await signInAtIdentityProvider(page, carol);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading", { name: "Plans" })).toBeVisible();

  await commentOn(
    page,
    async () => {
      await dragBox(page, frame.locator("#basic"), frame.locator("#pro"));
      await expect(page.getByRole("form", { name: "New comment" })).toContainText(
        /^2 elements: div#basic .*, div#pro /,
      );
    },
    "Compare these.",
  );

  expect((await firstGroupParts(client, diorama.id)).map(({ selector }) => selector)).toEqual([
    "#basic",
    "#pro",
  ]);
});

const sectionedPage = `<!doctype html>
<main>
  <h1>Quarterly report</h1>
  <section id="totals">
    <h2>Totals</h2>
    <p id="revenue">Revenue grew <b>strongly</b>.</p>
  </section>
</main>`;

test("from the keyboard, a viewer picks with arrow keys, out to wrappers, and cancels back to the button", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(await mcp(bob), sectionedPage, "Sections");
  await page.goto(diorama.url);
  await signInAtIdentityProvider(page, bob);
  await expect(
    page.frameLocator("#page").getByRole("heading", { name: "Quarterly report" }),
  ).toBeVisible();

  const commentButton = page
    .getByRole("toolbar", { name: "Comments" })
    .getByRole("button", { name: "Comment", exact: true });
  const composer = page.getByRole("form", { name: "New comment" });
  const hint = page.getByText("Out / in");

  await commentButton.focus();
  await page.keyboard.press("Enter");
  await expect(commentButton).toHaveAttribute("aria-pressed", "true");
  await expect(hint).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(commentButton).toHaveAttribute("aria-pressed", "false");
  await expect(hint).toBeHidden();
  await expect(commentButton).toBeFocused();

  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(composer).toContainText('h1 "Quarterly report"');
  await expect(composer.getByRole("textbox", { name: "Comment" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(composer).toBeHidden();
  await expect(commentButton).toBeFocused();

  // ↓ skips the section, which holds no text of its own, and the <b> inside the paragraph.
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(composer).toContainText('p#revenue "Revenue grew strongly."');
  await expect(hint).toBeHidden();
  await page.keyboard.press("Escape");

  await commentButton.click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(composer).toContainText('h1 "Quarterly report"');
  await page.keyboard.press("Escape");

  // With nothing outlined yet, Enter outlines the first target rather than choosing nothing.
  await commentButton.click();
  await page.keyboard.press("Enter");
  await expect(composer).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(composer).toContainText('h1 "Quarterly report"');
  await page.keyboard.press("Escape");
  await commentButton.focus();

  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(composer).toContainText("section#totals");
  await composer.getByRole("textbox", { name: "Comment" }).fill("Add last year.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(composer).toBeHidden();
  await expect(page.getByRole("button", { name: /^Comment 1: section#totals/ })).toBeFocused();
});

test("from the keyboard, Cmd/Ctrl+Enter adds and removes targets, and Enter comments on the group", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(await mcp(bob), sectionedPage, "Sections");
  await page.goto(diorama.url);
  await signInAtIdentityProvider(page, bob);
  await expect(
    page.frameLocator("#page").getByRole("heading", { name: "Quarterly report" }),
  ).toBeVisible();

  const announcement = page.locator("p[aria-live]");
  const composer = page.getByRole("form", { name: "New comment" });
  await page.getByRole("button", { name: "Comment", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(announcement).toHaveText('Added h1 "Quarterly report", 1 selected');
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(announcement).toHaveText('Added h2 "Totals", 2 selected');
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(announcement).toHaveText('Removed h2 "Totals", 1 selected');
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(announcement).toHaveText(/^Added p#revenue .*, 2 selected$/);
  // Letting go of the modifier finishes only groups made with the pointer.
  await expect(composer).toBeHidden();

  await page.keyboard.press("Enter");
  await expect(composer).toContainText('2 elements: h1 "Quarterly report", p#revenue');
});

test("in a view, keyboard picking reaches the diorama's page and announces each target", async ({
  page,
  mcp,
}) => {
  const { view, diorama } = await showInHost(page, await mcp(bob), {
    toolName: "create_diorama",
    args: { content: sectionedPage },
  });
  await expect(diorama.getByRole("heading", { name: "Quarterly report" })).toBeVisible();

  await view.getByRole("button", { name: "Comment", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await expect(view.locator("p[aria-live]")).toHaveText('h2 "Totals"');
  await page.keyboard.press("Enter");
  await expect(view.getByRole("form", { name: "New comment" })).toContainText('h2 "Totals"');
});

test("in a view, a comment is sent to the model and summarised in its context", async ({
  page,
  mcp,
}) => {
  const { view, diorama, events, toolCalls } = await showInHost(page, await mcp(alice), {
    toolName: "create_diorama",
    args: { content: reportPage },
    capabilities: { message: { text: {} }, updateModelContext: { text: {} } },
  });
  await expect(diorama.getByRole("heading", { name: "Quarterly report" })).toBeVisible();

  await commentOn(
    view,
    async () => {
      await diorama.getByRole("heading", { name: "Quarterly report" }).click();
    },
    "Which year?",
    { sendToModel: true },
  );

  await expect(view.getByRole("button", { name: /^Comment 1:/ })).toBeVisible();
  await expect.poll(() => events.filter(({ type }) => type === "message")).toHaveLength(1);
  const message = events.find(({ type }) => type === "message");
  expect(JSON.stringify(message?.params)).toMatch(
    /on h1 \\"Quarterly report\\":\\n\\nWhich year\?.*reply_to_comment \(comment_id cmt_[0-9a-hjkmnp-tv-z]{26}\)/,
  );
  await expect
    .poll(() => JSON.stringify(events.findLast(({ type }) => type === "update-model-context")))
    .toContain("1 unresolved comment threads");
  const contexts = events.filter(({ type }) => type === "update-model-context");
  expect(JSON.stringify(contexts)).not.toContain("Which year");
  expect(toolCalls).toEqual(expect.arrayContaining(["view_comments_add", "view_comments_list"]));
});

test("in a view, a comment that the chat refuses is saved, and says it wasn't sent", async ({
  page,
  mcp,
}) => {
  const { view, diorama } = await showInHost(page, await mcp(alice), {
    toolName: "create_diorama",
    args: { content: reportPage },
    capabilities: { message: { text: {} } },
    refuses: ["message"],
  });
  await expect(diorama.getByRole("heading", { name: "Quarterly report" })).toBeVisible();
  await commentOn(
    view,
    async () => {
      await diorama.getByRole("heading", { name: "Quarterly report" }).click();
    },
    "Which year?",
    { sendToModel: true },
  );
  const thread = view.getByRole("dialog", { name: "Comment thread" });
  await expect(thread).toContainText("Which year?");
  await expect(thread.getByRole("alert")).toHaveText(
    "Your comment was saved, but it couldn't be sent to the agent.",
  );
});

test("in a view, comments that can't be loaded say so, and load when tried again", async ({
  page,
  mcp,
}) => {
  let failing = true;
  const { view, diorama } = await showInHost(page, await mcp(alice), {
    toolName: "create_diorama",
    args: { content: reportPage },
    rewriteToolCall: (params) =>
      failing && params.name === "view_comments_list"
        ? { ...params, arguments: { diorama_id: typeId("dio", crypto.randomUUID()) } }
        : params,
  });
  await expect(diorama.getByRole("heading", { name: "Quarterly report" })).toBeVisible();
  await view.getByRole("button", { name: "Comments", exact: true }).click();
  const list = view.getByRole("dialog", { name: "All comments" });
  await expect(list.getByRole("alert")).toHaveText("Comments couldn't be loaded.");
  failing = false;
  await list.getByRole("button", { name: "Try again" }).click();
  await expect(list).toContainText("No comments yet.");
  await expect(view.getByRole("button", { name: "Comments: 0 open" })).toBeVisible();
});

test("in a view framed without allow-modals, a failed comment keeps its text and a thread is deleted from its menu", async ({
  page,
  mcp,
}) => {
  const client = await mcp(carol);
  const published = await publish(client, reportPage, "Report");
  let failNextComment = true;
  let failListAfterComment = false;
  let commented = false;
  const { view, diorama } = await showInHost(page, client, {
    toolName: "open_diorama",
    args: { diorama_id: published.id },
    rewriteToolCall: (params) => {
      const failing = {
        ...params,
        arguments: { ...params.arguments, diorama_id: typeId("dio", crypto.randomUUID()) },
      };
      if (params.name === "view_comments_add" && failNextComment) {
        failNextComment = false;
        return failing;
      }
      if (params.name === "view_comments_add") commented = true;
      if (params.name === "view_comments_list" && commented && failListAfterComment) {
        failListAfterComment = false;
        return failing;
      }
      return params;
    },
  });
  await expect(diorama.getByRole("heading", { name: "Quarterly report" })).toBeVisible();

  await view.getByRole("button", { name: "Comment", exact: true }).click();
  await diorama.getByRole("heading", { name: "Quarterly report" }).click();
  const composer = view.getByRole("form", { name: "New comment" });
  await composer.getByRole("textbox", { name: "Comment" }).fill("Which year?");
  await composer.getByRole("button", { name: "Comment" }).click();
  await expect(composer.getByRole("alert")).toHaveText("That didn't work. Try again.");
  await expect(composer.getByRole("textbox", { name: "Comment" })).toHaveValue("Which year?");

  await composer.getByRole("button", { name: "Comment" }).click();
  await expect(composer).toBeHidden();
  const marker = view.getByRole("button", { name: /^Comment 1:/ });
  await marker.click();
  const thread = view.getByRole("dialog", { name: "Comment thread" });
  await expect(thread.getByRole("alert")).toBeHidden();

  await thread.getByRole("button", { name: "Comment actions" }).click();
  const deleteThread = view.getByRole("menuitem", { name: "Delete thread" });
  await expect(deleteThread).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(deleteThread).toBeHidden();
  await expect(thread).toContainText("Which year?");

  await thread.getByRole("button", { name: "Comment actions" }).click();
  await deleteThread.click();
  await expect(marker).toBeHidden();
  const listed = await callTool(client, commentListSchema, "list_comments", {
    diorama_id: published.id,
  });
  expect(listed.threads).toEqual([]);

  // Saved but not reloaded: the composer says so, and keeps nothing to send twice.
  failListAfterComment = true;
  commented = false;
  await view.getByRole("button", { name: "Comment", exact: true }).click();
  await diorama.getByRole("heading", { name: "Quarterly report" }).click();
  await composer.getByRole("textbox", { name: "Comment" }).fill("Which quarter?");
  await composer.getByRole("button", { name: "Comment" }).click();
  await expect(composer.getByRole("alert")).toHaveText(
    "Your comment was saved, but the comments couldn't be reloaded.",
  );
  await expect(composer.getByRole("textbox", { name: "Comment" })).toHaveValue("");
});

test("in a view, a button whose write is under way is busy, and keeps the focus", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const published = await publish(client, reportPage, "Report");
  const { comment_id: threadId } = await callTool(client, commentIdSchema, "view_comments_add", {
    diorama_id: published.id,
    body: "Which year?",
  });
  await callTool(client, commentIdSchema, "reply_to_comment", {
    comment_id: threadId,
    body: "This one.",
  });
  let held = Promise.withResolvers<undefined>();
  const { view } = await showInHost(page, client, {
    toolName: "open_diorama",
    args: { diorama_id: published.id },
    rewriteToolCall: async (params) => {
      if (/^view_comments_(add|resolve|remove)$/.test(params.name)) await held.promise;
      return params;
    },
  });
  await view.getByRole("button", { name: "Comments: 1 open" }).click();
  await view.getByRole("button", { name: /Which year/ }).click();
  const thread = view.getByRole("dialog", { name: "Comment thread" });
  await expect(thread.getByRole("button", { name: "Comment actions" })).toHaveCount(1);

  const expectBusyUntilWritten = async (pressed: Locator, other: Locator) => {
    await expect(pressed).toHaveAttribute("aria-busy", "true");
    await expect(pressed).toBeFocused();
    await expect(other).toBeDisabled();
    await expect(other).toHaveAttribute("aria-busy", "false");
    held.resolve(undefined);
    await expect(other).toBeEnabled();
    held = Promise.withResolvers<undefined>();
  };

  const reply = thread.getByRole("button", { name: "Reply" });
  const resolve = thread.getByRole("button", { name: "Resolve" });
  await thread.getByRole("textbox", { name: "Reply" }).fill("Thanks");
  await reply.press("Enter");
  await expectBusyUntilWritten(reply, resolve);
  await expect(thread).toContainText("Thanks");

  const replyActions = thread.getByRole("button", { name: "Comment actions" }).last();
  await replyActions.press("Enter");
  await view.getByRole("menuitem", { name: "Delete", exact: true }).press("Enter");
  await expectBusyUntilWritten(replyActions, reply);
  await expect(thread).not.toContainText("Thanks");

  await resolve.press("Enter");
  await expect(resolve).toHaveAttribute("aria-busy", "true");
  held.resolve(undefined);
  const reopen = thread.getByRole("button", { name: "Reopen" });
  await expect(reopen).toBeEnabled();
  await expect(reopen).toBeFocused();

  held = Promise.withResolvers<undefined>();
  await reopen.press("Enter");
  await expect(reopen).toHaveAttribute("aria-busy", "true");
  await page.keyboard.press("Escape");
  await expect(thread).toBeHidden();
  held.resolve(undefined);
  await expect(view.getByRole("button", { name: "Comments: 1 open" })).toBeVisible();
});

test("the comments button opens and closes the list", async ({ page, mcp }) => {
  const diorama = await publish(await mcp(alice), reportPage, "Report");
  await page.goto(diorama.url);
  await signInAtIdentityProvider(page, alice);
  await expect(
    page.frameLocator("#page").getByRole("heading", { name: "Quarterly report" }),
  ).toBeVisible();

  const toolbar = page.getByRole("toolbar", { name: "Comments" });
  const listButton = toolbar.getByRole("button", { name: /^Comments/ });
  const list = page.getByRole("dialog", { name: "All comments" });
  await listButton.click();
  await expect(list).toBeVisible();
  await listButton.click();
  await expect(list).toBeHidden();
  await listButton.click();
  await expect(list).toBeVisible();
  const frame = page.locator("#page");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The page isn't shown");
  await frame.click({ position: { x: 4, y: box.height - 4 } });
  await expect(list).toBeHidden();

  await toolbar.getByRole("button", { name: "Comment", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(listButton).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
});

test("leaving a page stops picking, and a page without the runtime can't be picked in", async ({
  page,
  mcp,
}) => {
  const { diorama } = await callTool(await mcp(alice), publishedSchema, "create_diorama", {
    content: reportPage,
    files: [{ path: "notes.txt", content: "Plain notes" }],
  });
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  await expect(frame.getByRole("heading", { name: "Quarterly report" })).toBeVisible();

  const commentButton = page
    .getByRole("toolbar", { name: "Comments" })
    .getByRole("button", { name: "Comment", exact: true });
  await commentButton.click();
  await expect(commentButton).toHaveAttribute("aria-pressed", "true");
  await frame.locator("body").evaluate(() => {
    window.location.assign("notes.txt");
  });
  await expect(frame.getByText("Plain notes")).toBeVisible();
  await expect(commentButton).toHaveAttribute("aria-pressed", "false");
  await expect(commentButton).toBeDisabled();
  // Clicking it closed its tooltip, which opens again only once the pointer comes back.
  await page.mouse.move(0, 0);
  await commentButton.hover();
  await expect(page.getByText("This page can't take comments")).toBeVisible();
});

test("a comment anchors to the page it was made on, and its marker shows only there", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const { diorama } = await callTool(client, publishedSchema, "create_diorama", {
    content: reportPage,
    files: [{ path: "about.html", content: "<h1>About us</h1>" }],
  });
  await openSignedIn(page, diorama.url, alice);
  const frame = page.frameLocator("#page");
  const goTo = async (path: string) => {
    await frame.locator("body").evaluate((_, to) => {
      window.location.assign(to);
    }, path);
  };
  await expect(frame.getByRole("heading", { name: "Quarterly report" })).toBeVisible();
  await goTo("about.html");
  await expect(frame.getByRole("heading", { name: "About us" })).toBeVisible();

  await commentOn(
    page,
    async () => {
      await frame.getByRole("heading", { name: "About us" }).click();
    },
    "Add the team.",
  );
  const marker = page.getByRole("button", { name: /^Comment 1: h1 "About us"/ });
  await expect(marker).toBeVisible();
  const listed = await callTool(client, commentListSchema, "list_comments", {
    diorama_id: diorama.id,
  });
  expect(listed.threads.map(({ anchor }) => anchor?.page)).toEqual(["about.html"]);

  await goTo("index.html");
  await expect(frame.getByRole("heading", { name: "Quarterly report" })).toBeVisible();
  await expect(marker).toBeHidden();

  await goTo("about.html");
  await expect(frame.getByRole("heading", { name: "About us" })).toBeVisible();
  await expect(marker).toBeVisible();
});

test("in the shell, comments written elsewhere show up live, and go when deleted", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publish(client, reportPage, "Report");
  await page.goto(diorama.url);
  await signInAtIdentityProvider(page, alice);
  await expect(
    page.frameLocator("#page").getByRole("heading", { name: "Quarterly report" }),
  ).toBeVisible();
  const marker = page.getByRole("button", { name: /^Comment 1: h1 "Quarterly report"/ });
  await expect(page.getByRole("toolbar", { name: "Comments" })).toBeVisible();

  const { comment_id: threadId } = await callTool(client, commentIdSchema, "view_comments_add", {
    diorama_id: diorama.id,
    body: "Which year?",
    anchor: {
      kind: "element",
      page: "index.html",
      label: 'h1 "Quarterly report"',
      selector: "body > h1:nth-of-type(1)",
    },
  });
  await expect(marker).toBeVisible();

  await callTool(client, z.object({}), "view_comments_remove", { comment_id: threadId });
  await expect(marker).toBeHidden();
});

test("deleting a comment that someone else replied to leaves a placeholder and their reply", async ({
  page,
  mcp,
  share,
}) => {
  const [alicesClient, bobsClient] = await Promise.all([mcp(alice), mcp(bob)]);
  const diorama = await publish(alicesClient, reportPage, "Report");
  await share(diorama.id, { people: { [bob]: "commenter" } });
  const { comment_id: threadId } = await callTool(
    alicesClient,
    commentIdSchema,
    "view_comments_add",
    { diorama_id: diorama.id, body: "Which year?" },
  );
  await callTool(bobsClient, commentIdSchema, "view_comments_add", {
    diorama_id: diorama.id,
    body: "This one.",
    reply_to: threadId,
  });
  await openSignedIn(page, diorama.url, alice);
  await page.getByRole("button", { name: "Comments: 1 open" }).click();
  await page.getByRole("button", { name: /Which year/ }).click();
  const thread = page.getByRole("dialog", { name: "Comment thread" });

  await thread.getByRole("button", { name: "Comment actions" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();

  await expect(thread.getByRole("listitem")).toHaveText([/^Deleted comment$/, /This one\.$/]);
  await expect(thread.getByRole("button", { name: "Comment actions" })).toBeHidden();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Comments: 1 open" }).click();
  await expect(page.getByRole("button", { name: /Deleted comment/ })).toBeVisible();
});

test("in the shell, a thread resolved by an agent's publish closes live", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const diorama = await publish(client, reportPage, "Report");
  const { comment_id: threadId } = await callTool(client, commentIdSchema, "view_comments_add", {
    diorama_id: diorama.id,
    body: "Which year?",
    anchor: {
      kind: "element",
      page: "index.html",
      label: 'h1 "Quarterly report"',
      selector: "body > h1:nth-of-type(1)",
    },
  });
  await page.goto(diorama.url);
  await signInAtIdentityProvider(page, alice);
  const marker = page.getByRole("button", { name: /^Comment 1: h1 "Quarterly report"/ });
  await expect(marker).toBeVisible();
  await expect(page.getByRole("button", { name: "Comments: 1 open" })).toBeVisible();

  const published = await publishVersion(
    client,
    diorama,
    reportPage.replace("Quarterly report", "Quarterly report 2026"),
    [threadId],
  );
  expect(published.resolved_comment_ids).toStrictEqual([threadId]);
  await expect(page.getByRole("button", { name: "Comments: 0 open" })).toBeVisible();
  await expect(marker).toBeHidden();
});
