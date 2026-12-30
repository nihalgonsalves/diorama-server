import { commentIdSchema } from "@diorama-server/server/shared/comments";
import { agentProposalSchema } from "@diorama-server/server/shared/sharing-proposals";
import type { Locator, Page } from "@playwright/test";

import { openThreadFromList } from "../../src/comments.ts";
import { alice, bob, carol, expect, test } from "../../src/fixtures.ts";
import { showInHost } from "../../src/host.ts";
import { callTool, publish, publishVersion } from "../../src/mcp.ts";
import { chooseFromMenu, listTab, type Scope } from "../../src/menus.ts";
import { publishSample } from "../../src/sample-pages.ts";
import { openSignedIn, signIn } from "../../src/sign-in.ts";
import { dioramaOrigin, homeUrl, sharedEmail, unverifiedEmail } from "../../src/stack.ts";
import { expectToIgnoreFastClicks } from "../../src/stolen-clicks.ts";

const shareDialog = (page: Page, title: string) =>
  page.getByRole("dialog", { name: `Share ${title}` });

const peopleIn = (dialog: Locator) =>
  dialog.getByRole("list", { name: "People with access" }).getByRole("listitem");

const openShareDialog = async (page: Page, title: string) => {
  await chooseFromMenu(page, title, "Share…");
  const dialog = shareDialog(page, title);
  await expect(peopleIn(dialog).first()).toBeVisible();
  return dialog;
};

const personIn = (dialog: Locator, email: string) => peopleIn(dialog).filter({ hasText: email });

const emailField = (dialog: Locator) =>
  dialog.getByRole("textbox", { name: "Add people by email" });

const chooseRole = async (
  dialog: Locator,
  trigger: Locator,
  choice: string | RegExp,
  role: "menuitem" | "menuitemradio" = "menuitemradio",
) => {
  await trigger.click();
  await dialog.page().getByRole(role, { name: choice, exact: true }).click();
};

const addPerson = async (dialog: Locator, email: string) => {
  await emailField(dialog).fill(email);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
};

const roleMenuOf = (dialog: Locator, email: string) =>
  personIn(dialog, email).getByRole("button", { name: /^Role for/ });

const expectStatus = async (dialog: Locator, status: string) => {
  await expect(dialog.getByRole("status").filter({ hasText: status })).toBeVisible();
};

const actionsIn = async (page: Page, title: string) => {
  const items = page.getByRole("menuitem");
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await expect(items.first()).toBeVisible();
  const names = await items.allTextContents();
  await page.keyboard.press("Escape");
  return names;
};

test(
  "the owner shares with a person, whose open page follows each role and then closes",
  { tag: "@framed-page" },
  async ({ page, browser, mcp, finder }) => {
    const [owner] = await Promise.all([mcp(finder), mcp(bob)]);
    const title = `Shared ${crypto.randomUUID()}`;
    const diorama = await publish(owner, "<h1>Shared</h1>", title);
    await openSignedIn(page, diorama.url, finder);
    const dialog = await openShareDialog(page, title);
    await expect(page).toHaveURL(`${diorama.url}#_diorama/share`);
    await addPerson(dialog, bob);
    await expectStatus(dialog, "1 person added.");

    await using bobsContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const bobsPage = await bobsContext.newPage();
    await openSignedIn(bobsPage, diorama.url, bob);
    await expect(bobsPage.frameLocator("#page").getByRole("heading")).toHaveText("Shared");
    const comments = bobsPage.getByRole("toolbar", { name: "Comments" });
    const comment = comments.getByRole("button", { name: "Comment", exact: true });
    await expect(comments).toBeVisible();
    await expect(comment).toBeHidden();

    await chooseRole(dialog, roleMenuOf(dialog, bob), "Commenter");
    await expect(comment).toBeVisible();

    await chooseRole(dialog, roleMenuOf(dialog, bob), "Remove", "menuitem");
    await expect(
      bobsPage.getByText("This doesn't exist, or you don't have access to it."),
    ).toBeVisible();
    await expect(bobsPage.locator("#page")).toBeHidden();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(page).toHaveURL(diorama.url);
  },
);

test("a link that opens the share dialog doesn't let fast clicks change access", async ({
  page,
  mcp,
}) => {
  const title = `Linked ${crypto.randomUUID()}`;
  const diorama = await publish(await mcp(alice), "<h1>Linked</h1>", title);
  await openSignedIn(page, homeUrl, alice);
  await page.goto(`${diorama.url}#_diorama/share`);
  const generalAccess = shareDialog(page, title).getByRole("button", { name: /^General access/ });

  await expectToIgnoreFastClicks(generalAccess);
  await expect(page.getByRole("menu")).toBeHidden();

  await generalAccess.click();
  await expect(page.getByRole("menuitemradio", { name: /^Everyone at/ })).toBeVisible();
});

test(
  "what is shared with everyone opens for them, and shows only under its own tab",
  { tag: "@framed-page" },
  async ({ page, browser, mcp }) => {
    const title = `Everyone's ${crypto.randomUUID()}`;
    const diorama = await publish(await mcp(alice), "<h1>For all</h1>", title);
    await openSignedIn(page, homeUrl, alice);
    const dialog = await openShareDialog(page, title);
    const scope = dialog.getByRole("button", { name: /^General access/ });
    await chooseRole(dialog, scope, /^Everyone at/);
    await expectStatus(dialog, "has access.");

    await using carolsContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const carolsPage = await carolsContext.newPage();
    const search = new URLSearchParams({ q: title });
    await openSignedIn(carolsPage, `${homeUrl}?${search}`, carol);
    const link = carolsPage.getByRole("link", { name: title });
    await expect(carolsPage.getByText(`No results for “${title}” in Home.`)).toBeVisible();

    await listTab(carolsPage, /^Everyone at/).click();
    await expect(link).toBeVisible();
    await expect(carolsPage).toHaveURL(/[?&]scope=everyone/);
    await carolsPage.reload();
    await expect(link).toContainText("Alice");
    await link.click();
    await expect(carolsPage.frameLocator("#page").getByRole("heading")).toHaveText("For all");
    expect(await actionsIn(carolsPage, title)).not.toContain("Leave…");
    await expect(carolsPage).toHaveURL(diorama.url);
  },
);

test("adding several people finds the known ones, and leaves the others to correct", async ({
  page,
  mcp,
  finder,
}) => {
  const [owner] = await Promise.all([mcp(finder), mcp(bob)]);
  const title = `Several ${crypto.randomUUID()}`;
  const diorama = await publish(owner, "<h1>Several</h1>", title);
  await openSignedIn(page, `${diorama.url}#_diorama/share`, finder);
  const dialog = shareDialog(page, title);
  await addPerson(dialog, `Bob <BOB@example.com>; nobody@example.com, not-an-email`);
  await expectStatus(dialog, "1 person added.");
  await expect(personIn(dialog, bob)).toBeVisible();
  await expect(emailField(dialog)).toHaveValue("not-an-email, nobody@example.com");
  await expect(emailField(dialog)).toHaveAccessibleDescription(
    /not-an-email isn’t a full email address.*nobody@example.com hasn’t signed in here yet/s,
  );
});

test("a save over another window's change shows the latest access instead", async ({
  page,
  mcp,
  share,
}) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob), mcp(carol)]);
  const title = `Conflict ${crypto.randomUUID()}`;
  const diorama = await publish(owner, "<h1>Conflict</h1>", title);
  await share(diorama.id, { people: { [bob]: "viewer" } });
  await openSignedIn(page, `${diorama.url}#_diorama/share`, alice);
  const dialog = shareDialog(page, title);
  await expect(personIn(dialog, bob)).toBeVisible();

  await share(diorama.id, { people: { [bob]: "viewer", [carol]: "viewer" } });
  await chooseRole(dialog, roleMenuOf(dialog, bob), "Commenter");
  await expectStatus(dialog, "Access changed in another window.");
  await expect(roleMenuOf(dialog, bob)).toHaveText("Viewer");
  await expect(roleMenuOf(dialog, carol)).toHaveText("Viewer");

  await chooseRole(dialog, roleMenuOf(dialog, bob), "Commenter");
  await expectStatus(dialog, "Role changed.");
});

test("removing people elsewhere while a role menu is open keeps the focus in the dialog", async ({
  page,
  mcp,
  share,
}) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob), mcp(carol)]);
  const title = `Removed ${crypto.randomUUID()}`;
  const diorama = await publish(owner, "<h1>Removed</h1>", title);
  await share(diorama.id, { people: { [bob]: "viewer", [carol]: "viewer" } });
  await openSignedIn(page, `${diorama.url}#_diorama/share`, alice);
  const dialog = shareDialog(page, title);
  await peopleIn(dialog).getByRole("button").first().click();
  await expect(page.getByRole("menuitemradio", { name: "Viewer" })).toBeVisible();

  await share(diorama.id, {});
  // The list reloads when its window is shown again.
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );

  await expect(personIn(dialog, bob)).toBeHidden();
  await expect(personIn(dialog, carol)).toBeHidden();
  await expect(emailField(dialog)).toBeFocused();
});

test("a menu pressed during a save doesn't open once it ends", async ({ page, mcp, share }) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob), mcp(carol)]);
  const title = `Slow ${crypto.randomUUID()}`;
  const diorama = await publish(owner, "<h1>Slow</h1>", title);
  await share(diorama.id, { people: { [bob]: "viewer", [carol]: "viewer" } });
  await openSignedIn(page, `${diorama.url}#_diorama/share`, alice);
  const dialog = shareDialog(page, title);
  await expect(personIn(dialog, bob)).toBeVisible();
  const answer = Promise.withResolvers<undefined>();
  await page.route(`**/dioramas/${diorama.id}/sharing`, async (route) => {
    await answer.promise;
    await route.continue();
  });

  await chooseRole(dialog, roleMenuOf(dialog, bob), "Editor");
  await expectStatus(dialog, "Saving…");
  await roleMenuOf(dialog, carol).click({ force: true });
  // Base UI opens a menu in the frame after the press.
  await page.evaluate(async () => {
    const { promise, resolve } = Promise.withResolvers<number>();
    requestAnimationFrame(() => requestAnimationFrame(resolve));
    await promise;
  });
  answer.resolve(undefined);
  await expectStatus(dialog, "Role changed.");
  await expect(page.getByRole("menu")).toBeHidden();
});

test("the owner chooses between people with one email, and confirms an unverified one", async ({
  page,
  mcp,
  finder,
}) => {
  const title = `Unsure ${crypto.randomUUID()}`;
  const diorama = await publish(await mcp(finder), "<h1>Unsure</h1>", title);
  await openSignedIn(page, `${diorama.url}#_diorama/share`, finder);
  const dialog = shareDialog(page, title);
  const choices = dialog.getByRole("listitem").filter({ hasText: "Joined" });

  await addPerson(dialog, `${sharedEmail}, ${unverifiedEmail}`);
  await expect(choices).toHaveCount(2);
  await expect(peopleIn(dialog)).toHaveCount(1);
  const samSecond = choices.filter({ hasText: "Sam Second" });
  await expect(samSecond).toContainText(sharedEmail);
  await expect(samSecond).toContainText(/Joined .*March.*2026|Joined .*2026.*March/);
  await samSecond.getByRole("button", { name: /^Add/ }).click();
  await expectStatus(dialog, "1 person added.");

  await expect(choices).toHaveText(/Max.*Joined/s);
  await expect(peopleIn(dialog)).toHaveCount(2);
  await expect(personIn(dialog, sharedEmail)).toContainText("Sam Second");
  await choices.getByRole("button", { name: /^Add anyway/ }).click();
  await expect(personIn(dialog, unverifiedEmail)).toContainText("Max");
  await expect(emailField(dialog)).toHaveValue("");
});

test("the dialog works with the keyboard alone", async ({ page, mcp, finder }) => {
  const [owner] = await Promise.all([mcp(finder), mcp(bob)]);
  const title = `Keys ${crypto.randomUUID()}`;
  const diorama = await publish(owner, "<h1>Keys</h1>", title);
  await openSignedIn(page, diorama.url, finder);
  const dialog = await openShareDialog(page, title);
  const { keyboard } = page;

  await expect(emailField(dialog)).toBeFocused();
  await keyboard.type(bob);
  await keyboard.press("Enter");
  await expectStatus(dialog, "1 person added.");
  await expect(emailField(dialog)).toBeFocused();

  await keyboard.press("Tab");
  await expect(roleMenuOf(dialog, bob)).toBeFocused();
  await expect(roleMenuOf(dialog, bob)).toBeEnabled();
  await keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Viewer" })).toBeFocused();
  await keyboard.press("ArrowDown");
  await keyboard.press("Enter");
  await expectStatus(dialog, "Role changed.");
  await expect(roleMenuOf(dialog, bob)).toBeFocused();

  await keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Viewer" })).toBeFocused();
  await keyboard.press("End");
  await keyboard.press("Enter");
  await expectStatus(dialog, "Access removed.");
  await expect(emailField(dialog)).toBeFocused();

  await keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: /^General access/ })).toBeFocused();
  await keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(dialog).toBeVisible();
  await keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: `Actions for ${title}` })).toBeFocused();
});

test("a person leaves a diorama, which then neither opens nor shows in their lists", async ({
  page,
  mcp,
  share,
}) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob)]);
  const title = `Left ${crypto.randomUUID()}`;
  const diorama = await publish(owner, "<h1>Left</h1>", title);
  await share(diorama.id, { people: { [bob]: "editor" } });
  await openSignedIn(page, diorama.url, bob);
  await chooseFromMenu(page, title, "Leave…");
  await page.getByRole("alertdialog").getByRole("button", { name: "Leave" }).click();

  await expect(page).toHaveURL(homeUrl);
  await expect(page.getByText(`You left “${title}”.`)).toBeVisible();
  await page.goto(`${homeUrl}?${new URLSearchParams({ q: title })}`);
  await expect(page.getByText(`No results for “${title}” in Home.`)).toBeVisible();
  expect((await page.goto(diorama.url))?.status()).toBe(404);
});

test("a share link opens the dialog after signing in, for the owner alone", async ({
  page,
  browser,
  mcp,
  share,
}) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob)]);
  const title = `Linked ${crypto.randomUUID()}`;
  const diorama = await publish(owner, "<h1>Linked</h1>", title);
  await share(diorama.id, { people: { [bob]: "editor" } });
  await openSignedIn(page, `${diorama.url}#_diorama/share`, alice);
  const dialog = shareDialog(page, title);
  await expect(personIn(dialog, bob)).toBeVisible();

  await using bobsContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const bobsPage = await bobsContext.newPage();
  await bobsPage.goto(`${diorama.url}#_diorama/share`);
  await signIn(bobsPage, bob);
  await expect(bobsPage.getByRole("region", { name: "Notifications" })).toContainText(
    "Only the owner can share this.",
  );
  await expect(bobsPage).toHaveURL(diorama.url);
  await expect(bobsPage.getByRole("dialog", { name: /^Share/ })).toBeHidden();
});

const expectControls = async (scope: Scope, title: string, mayComment: boolean) => {
  const toolbar = scope.getByRole("toolbar", { name: "Comments" });
  await openThreadFromList(scope, /From the owner/);
  await expect(scope.getByRole("dialog", { name: "Comment thread" })).toContainText(
    "From the owner",
  );
  await expect(scope.getByRole("button", { name: "Resolve" })).toHaveCount(0);
  await expect(scope.getByRole("button", { name: "Reply" })).toHaveCount(mayComment ? 1 : 0);
  await expect(toolbar.getByRole("button", { name: "Comment", exact: true })).toHaveCount(
    mayComment ? 1 : 0,
  );

  await scope.getByRole("button", { name: `Actions for ${title}` }).click();
  await expect(scope.getByRole("menuitem", { name: "Pin" })).toBeVisible();
  await expect(
    scope.getByRole("menuitem", { name: /^(Share|Edit details|Archive|Delete)/ }),
  ).toHaveCount(0);
};

for (const [role, mayComment] of [
  ["viewer", false],
  ["commenter", true],
] as const) {
  test(`a ${role} sees only the controls they can use, in the shell and in a view`, async ({
    page,
    browser,
    mcp,
    share,
  }) => {
    const [owner, reader] = await Promise.all([mcp(alice), mcp(bob)]);
    const diorama = await publishSample(owner, "versions");
    const { title } = diorama;
    await callTool(owner, commentIdSchema, "view_comments_add", {
      diorama_id: diorama.id,
      body: "From the owner",
    });
    await share(diorama.id, { people: { [bob]: role } });

    await openSignedIn(page, diorama.url, bob);
    await using chatContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const { view } = await showInHost(await chatContext.newPage(), reader, {
      toolName: "open_diorama",
      args: { diorama_id: diorama.id },
      capabilities: { openLinks: {} },
    });

    await Promise.all([page, view].map(async (scope) => expectControls(scope, title, mayComment)));
  });
}

test("in a view, the owner's menu opens the share dialog in the browser", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const diorama = await publish(client, "<h1>In chat</h1>", "In chat");
  const { view, events } = await showInHost(page, client, {
    toolName: "open_diorama",
    args: { diorama_id: diorama.id },
    capabilities: { openLinks: {} },
  });
  await chooseFromMenu(view, "In chat", "Share in the browser…");
  await expect
    .poll(() => events)
    .toContainEqual({ type: "open-link", params: { url: `${diorama.url}#_diorama/share` } });
});

test(
  "an editor's version reaches the owner's open page, which a viewer opens too",
  { tag: "@framed-page" },
  async ({ page, browser, mcp, share }) => {
    const [owner, editor] = await Promise.all([mcp(alice), mcp(bob)]);
    const diorama = await publish(owner, "<h1>First</h1>", "Plan");
    await openSignedIn(page, diorama.url, alice);
    const heading = page.frameLocator("#page").getByRole("heading");
    await expect(heading).toHaveText("First");

    await share(diorama.id, { people: { [bob]: "editor" } });
    await publishVersion(editor, diorama, "<h1>Second</h1>");
    await expect(heading).toHaveText("Second");

    await share(diorama.id, { people: { [bob]: "viewer" } });
    await using viewerContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const viewerPage = await viewerContext.newPage();
    await openSignedIn(viewerPage, diorama.url, bob);
    await expect(viewerPage.frameLocator("#page").getByRole("heading")).toHaveText("Second");
    await viewerPage.goto(`${dioramaOrigin(diorama.id)}/`);
    await expect(viewerPage.getByRole("heading")).toHaveText("Second");
  },
);

test(
  "pages that a viewer has open stop reading and writing once their access ends",
  { tag: "@framed-page" },
  async ({ page, browser, mcp, share }) => {
    const [owner, viewer] = await Promise.all([mcp(alice), mcp(bob)]);
    const diorama = await publishSample(owner, "page-data");
    await share(diorama.id, { people: { [bob]: "viewer" } });

    await openSignedIn(page, diorama.url, alice);
    const ownersPage = page.frameLocator("#page");
    await using chatContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const { diorama: inChat } = await showInHost(await chatContext.newPage(), viewer, {
      toolName: "open_diorama",
      args: { diorama_id: diorama.id },
    });
    await using shellContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const shellPage = await shellContext.newPage();
    await openSignedIn(shellPage, diorama.url, bob);
    const inShell = shellPage.frameLocator("#page");
    const viewersPages = [inChat, inShell];
    const save = async (scope: typeof ownersPage, text: string) => {
      await scope.getByLabel("Note").fill(text);
      await scope.getByRole("button", { name: "Save", exact: true }).click();
    };

    await expect(inShell.getByRole("blockquote")).toHaveText(
      "A note that was there before anyone opened the page.",
    );
    await save(inShell, "from the viewer");
    await Promise.all(
      [ownersPage, ...viewersPages].map(async (scope) =>
        expect(scope.getByRole("blockquote")).toHaveText("from the viewer"),
      ),
    );

    await share(diorama.id, {});
    await save(ownersPage, "after the viewer left");
    await expect(ownersPage.getByRole("blockquote")).toHaveText("after the viewer left");

    await expect(
      shellPage.getByText("This doesn't exist, or you don't have access to it."),
    ).toBeVisible();
    await save(inChat, "too late");
    await expect(inChat.getByText(/^Not saved/)).toBeVisible();
    await expect(inChat.getByRole("blockquote")).toHaveText("from the viewer");
    await expect(ownersPage.getByRole("blockquote")).toHaveText("after the viewer left");

    expect((await shellPage.reload())?.status()).toBe(404);
    expect((await shellPage.goto(`${dioramaOrigin(diorama.id)}/`))?.status()).toBe(404);
  },
);

test(
  "the owner deletes a viewer's user data, and the viewer's open page shows it",
  { tag: "@framed-page" },
  async ({ page, browser, mcp, share }) => {
    const [owner] = await Promise.all([mcp(alice), mcp(bob)]);
    const title = `Private ${crypto.randomUUID()}`;
    const diorama = await publish(
      owner,
      `<!doctype html>
<output>Loading</output>
<button>Save</button>
<script type="module">
  const db = await diorama.use("data");
  const note = db.doc("data/users/" + db.user.id + "/note");
  note.onSnapshot(({ exists }) => {
    document.querySelector("output").textContent = exists ? "Saved" : "Nothing saved";
  });
  document.querySelector("button").onclick = () => note.set({ text: "Secret" }, { ifVersion: null });
</script>`,
      title,
    );
    await share(diorama.id, { people: { [bob]: "viewer" } });
    await using viewerContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const viewerPage = await viewerContext.newPage();
    await openSignedIn(viewerPage, diorama.url, bob);
    const viewed = viewerPage.frameLocator("#page");
    await viewed.getByRole("button", { name: "Save" }).click();
    await expect(viewed.getByRole("status")).toHaveText("Saved");

    await openSignedIn(page, diorama.url, alice);
    const dialog = await openShareDialog(page, title);
    await dialog.getByText("User data", { exact: true }).click();
    await expect(
      dialog.getByRole("list", { name: "People with user data" }).getByRole("listitem"),
    ).toContainText("1 document");
    await dialog.getByRole("button", { name: /^Delete user data of Bob/ }).click();
    const confirmation = page.getByRole("alertdialog", {
      name: "Permanently delete Bob’s page data?",
    });
    const confirm = confirmation.getByRole("button", { name: "Delete", exact: true });
    await page.context().setOffline(true);
    await confirm.click();
    await expect(confirmation.getByText("Deleting failed. Try again.")).toBeVisible();
    await page.context().setOffline(false);
    await expect(viewed.getByRole("status")).toHaveText("Saved");
    await confirm.click();

    await expect(viewed.getByRole("status")).toHaveText("Nothing saved");
    await expectStatus(dialog, "User data deleted.");
    await expect(dialog.getByText("User data", { exact: true })).toBeHidden();
  },
);

test("the owner reviews what an agent proposes, and shares only after a deliberate click", async ({
  page,
  mcp,
}) => {
  const [owner] = await Promise.all([mcp(alice), mcp(bob)]);
  const title = `Proposed ${crypto.randomUUID()}`;
  const diorama = await publish(owner, "<h1>Proposed</h1>", title);
  const unknown = `nobody-${crypto.randomUUID()}@example.com`;
  const propose = async (people: { email: string; role: string }[]) =>
    callTool(owner, agentProposalSchema, "propose_sharing", { diorama_id: diorama.id, people });
  const { review_url: reviewUrl = "", proposal_id } = await propose([
    { email: bob, role: "commenter" },
    { email: unknown, role: "viewer" },
  ]);

  await openSignedIn(page, homeUrl, alice);
  await page.goto(reviewUrl);
  const dialog = page.getByRole("dialog", { name: `wants to share “${title}”` });
  const share = dialog.getByRole("button", { name: "Share", exact: true });
  await expect(dialog.getByRole("listitem").filter({ hasText: bob })).toContainText("Commenter");
  await expect(share).toBeDisabled();
  await dialog.getByRole("button", { name: `Remove ${unknown}` }).click();
  await expect(share).toBeDisabled();
  await expectToIgnoreFastClicks(share);
  await share.click();
  await expect(dialog.getByRole("status")).toContainText("Shared.");
  await expect(
    callTool(owner, agentProposalSchema, "check_sharing_proposal", {
      diorama_id: diorama.id,
      proposal_id,
    }),
  ).resolves.toMatchObject({ status: "approved" });
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(diorama.url);
  const settings = await openShareDialog(page, title);
  await expect(roleMenuOf(settings, bob)).toHaveText("Commenter");
});
