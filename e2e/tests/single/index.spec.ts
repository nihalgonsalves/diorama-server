import {
  archivedStateSchema,
  dioramaWithFilesSchema,
} from "@diorama-server/server/shared/diorama-tools";
import type { FrameLocator, Page } from "@playwright/test";

import { appName } from "../../src/app-name.ts";
import {
  alice,
  bob,
  expect,
  type McpClients,
  type ShareDiorama,
  test,
} from "../../src/fixtures.ts";
import { showInHost } from "../../src/host.ts";
import { expectHydrated } from "../../src/hydration.ts";
import { callTool, publish, publishVersion } from "../../src/mcp.ts";
import { chooseFromMenu, listTab, type Scope, showStatus } from "../../src/menus.ts";
import { openSignedIn, signIn } from "../../src/sign-in.ts";
import { appUrl, homeUrl } from "../../src/stack.ts";

const markDocument = async (page: Page) => {
  await page.evaluate(() => Object.assign(window, { sameDocument: true }));
};

const isSameDocument = async (page: Page) => page.evaluate(() => "sameDocument" in window);

test(
  "the index opens dioramas in the shell and back, in the same document",
  { tag: "@framed-page" },
  async ({ page, mcp }) => {
    const title = `Indexed ${crypto.randomUUID()}`;
    const diorama = await publish(await mcp(alice), "<h1>From the index</h1>", title);

    await page.goto(appUrl.href);
    await signIn(page, alice);
    await expect(page).toHaveURL(homeUrl);
    await markDocument(page);

    const link = page.getByRole("link", { name: title });
    await expectHydrated(link);
    await link.click();
    await expect(page).toHaveURL(diorama.url);
    await expect(
      page.frameLocator("#page").getByRole("heading", { name: "From the index" }),
    ).toBeVisible();
    expect(await isSameDocument(page)).toBe(true);

    await page.goBack();
    await expect(page).toHaveURL(homeUrl);
    await expect(page.getByRole("link", { name: title })).toBeVisible();

    await page.goForward();
    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: appName })
      .click();
    await expect(page).toHaveURL(homeUrl);
    await expect(page.getByRole("link", { name: title })).toBeVisible();
    expect(await isSameDocument(page)).toBe(true);
  },
);

test(
  "a navigation after the session ends signs in again, and comes back",
  { tag: "@framed-page" },
  async ({ page, mcp }) => {
    const title = `Expired ${crypto.randomUUID()}`;
    const diorama = await publish(await mcp(alice), "<h1>After signing in</h1>", title);

    await page.goto(appUrl.href);
    await signIn(page, alice);
    await expect(page.getByRole("link", { name: title })).toBeVisible();
    await page.context().clearCookies({ domain: appUrl.hostname });

    await page.getByRole("link", { name: title }).click();
    await signIn(page, alice);
    await expect(page).toHaveURL(diorama.url);
    await expect(
      page.frameLocator("#page").getByRole("heading", { name: "After signing in" }),
    ).toBeVisible();
  },
);

test(
  "on a narrow screen, a click in the page closes the account menu",
  { tag: "@framed-page" },
  async ({ page, mcp }) => {
    const title = `Narrow ${crypto.randomUUID()}`;
    const diorama = await publish(await mcp(alice), "<h1>Narrow</h1>", title);
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto(diorama.url);
    await signIn(page, alice);

    const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(breadcrumb.getByRole("link", { name: appName })).toBeVisible();
    await expect(breadcrumb.getByText(title)).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();

    // A click in the page closes the menu, even when the page had focus before it opened.
    const heading = page.frameLocator("#page").getByRole("heading", { name: "Narrow" });
    await heading.click();
    await page.getByRole("button", { name: "Account" }).click();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    // Beside the menu.
    await heading.click({ position: { x: 5, y: 5 } });
    await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();

    await page.getByRole("button", { name: "Account" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByText("You’re signed out.")).toBeVisible();
  },
);

test("cards show the og:image of each diorama's current version, on the index and in a chat", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `Covered ${crypto.randomUUID()}`;
  await callTool(client, dioramaWithFilesSchema, "create_diorama", {
    content: `<!doctype html><title>${title}</title><meta property="og:image" content="cover.svg">`,
    files: [
      {
        path: "cover.svg",
        content:
          "<svg xmlns='http://www.w3.org/2000/svg' width='1200' height='630'><rect width='1200' height='630'/></svg>",
      },
    ],
  });
  // Thumbnails load near the viewport, and pinned dioramas may come first.
  const naturalWidth = async (scope: Page | FrameLocator) => {
    const image = scope.getByRole("link", { name: title }).locator("img");
    await image.scrollIntoViewIfNeeded();
    return image.evaluate((element) =>
      element instanceof HTMLImageElement ? element.naturalWidth : 0,
    );
  };

  await page.goto(appUrl.href);
  await signIn(page, alice);
  await expect.poll(async () => naturalWidth(page)).toBe(1200);
  const { view } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: title },
  });
  await expect.poll(async () => naturalWidth(view)).toBe(1200);
});

const layout = (scope: Page | FrameLocator, name: "Grid" | "List") =>
  scope.getByRole("group", { name: "Layout" }).getByRole("button", { name });

const expectTitleCard = async (scope: Page | FrameLocator, title: string) => {
  const link = scope.getByRole("link", { name: title });
  await link.scrollIntoViewIfNeeded();
  const visibleTitles = link.getByText(title, { exact: true }).filter({ visible: true });
  const onCardAndBeside = 2;
  await expect(visibleTitles).toHaveCount(onCardAndBeside);
  await expect(link.locator("img")).toHaveCount(0);
};

test("a title card replaces a missing thumbnail, and one that fails to load", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const uncovered = `Uncovered ${marker}`;
  const broken = `Broken ${marker}`;
  await publish(client, "", uncovered);
  const { diorama } = await callTool(client, dioramaWithFilesSchema, "create_diorama", {
    content: `<!doctype html><title>${broken}</title><meta property="og:image" content="cover.png">`,
    files: [{ path: "cover.png", content: "not an image" }],
  });
  expect(diorama.has_thumbnail).toBe(true);

  await page.goto(`${homeUrl}?q=${marker}`);
  await signIn(page, alice);
  await expectTitleCard(page, uncovered);
  await expectTitleCard(page, broken);
  const { view } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: marker },
  });
  await layout(view, "Grid").click();
  await expectTitleCard(view, uncovered);
  await expectTitleCard(view, broken);
});

test("searching titles and descriptions, on the index and in a chat", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const alpha = `Alpha ${marker}`;
  const beta = `Beta ${marker}`;
  await publish(client, '<meta name="description" content="Sunny forecast">', alpha);
  await publish(client, '<meta name="description" content="Rainy forecast">', beta);

  await page.goto(appUrl.href);
  await signIn(page, alice);
  const search = page.getByRole("searchbox", { name: "Search library" });
  await markDocument(page);
  await search.fill(`${marker} SUNNY`);
  await expect(page).toHaveURL(`${homeUrl}?q=${marker}+SUNNY`);
  await expect(page.getByRole("link", { name: alpha })).toBeVisible();
  await expect(page.getByRole("link", { name: beta })).toBeHidden();
  await expect(search).toHaveValue(`${marker} SUNNY`);
  await expect(search).toBeFocused();
  expect(await isSameDocument(page)).toBe(true);
  await search.fill("");
  await expect(page).toHaveURL(homeUrl);
  await expect(page.getByRole("link", { name: beta })).toBeVisible();

  const { view, events } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: marker },
    capabilities: { updateModelContext: { text: {} } },
  });
  const viewSearch = view.getByRole("searchbox", { name: "Search library" });
  await expect(viewSearch).toHaveValue(marker);
  await expect(view.getByRole("link", { name: alpha })).toBeVisible();
  await expect(view.getByRole("link", { name: beta })).toBeVisible();
  await viewSearch.fill(`${marker} rainy`);
  await expect(view.getByRole("link", { name: alpha })).toBeHidden();
  await expect(view.getByRole("link", { name: beta })).toBeVisible();
  await expect
    .poll(() => JSON.stringify(events.findLast(({ type }) => type === "update-model-context")))
    .toContain(
      `searched the dioramas, theirs and those shared with them, in the view for \\"${marker} rainy\\"`,
    );
  expect(JSON.stringify(events.findLast(({ type }) => type === "update-model-context"))).toContain(
    beta,
  );
  await viewSearch.fill(`${marker} snowy`);
  await viewSearch.press("Enter");
  await expect(view.getByText(`No results for “${marker} snowy” in Home.`)).toBeVisible();
});

test("the index lists dioramas in the layout last picked, and a chat switches its own", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `Layout ${crypto.randomUUID()}`;
  await publish(client, "<h1>Layout</h1>", title);
  await page.goto(appUrl.href);
  await signIn(page, alice);

  await expect(layout(page, "Grid")).toHaveAttribute("aria-pressed", "true");
  await layout(page, "List").click();
  await expect(layout(page, "List")).toHaveAttribute("aria-pressed", "true");
  // Saved as the page goes on, so a reload could otherwise come first.
  await expect
    .poll(async () =>
      (await page.context().cookies(appUrl.href)).map(({ name, value }) => `${name}=${value}`),
    )
    .toContain("diorama-list-layout=list");
  await page.reload();
  await expect(layout(page, "List")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();

  const { view } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: title },
  });
  await expect(layout(view, "List")).toHaveAttribute("aria-pressed", "true");
  await layout(view, "Grid").click();
  await expect(layout(view, "Grid")).toHaveAttribute("aria-pressed", "true");
  await expect(view.getByRole("link", { name: new RegExp(title) })).toBeVisible();
});

test("in a chat, in full screen, More loads the next page of the list", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const older = `Older ${marker}`;
  const newer = `Newer ${marker}`;
  await publish(client, "<p>Older</p>", older);
  await publish(client, "<p>Newer</p>", newer);

  const { view, events } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: marker, limit: 1 },
    capabilities: { updateModelContext: { text: {} } },
    hostContext: { displayMode: "fullscreen" },
  });
  await expect(view.getByRole("link", { name: newer })).toBeVisible();
  await expect(view.getByRole("link", { name: older })).toBeHidden();
  await view.getByRole("button", { name: "More" }).click();
  await expect(view.getByRole("link", { name: older })).toBeVisible();
  await expect(view.getByRole("link", { name: newer })).toBeVisible();
  await expect(view.getByRole("button", { name: "More" })).toBeHidden();
  await expect
    .poll(() => JSON.stringify(events.findLast(({ type }) => type === "update-model-context")))
    .toContain(older);
});

test(
  "inline in a chat, Previous and Next page through the list, which keeps its page",
  { tag: "@framed-page" },
  async ({ page, mcp }) => {
    const client = await mcp(alice);
    const marker = crypto.randomUUID();
    const titles = Array.from({ length: 6 }, (_, index) => `Paged ${index} ${marker}`);
    for (const title of titles.toReversed()) {
      // oxlint-disable-next-line no-await-in-loop -- the list is in the order of publishing
      await publish(client, `<h1>${title}</h1>`, title);
    }
    const { view, diorama } = await showInHost(page, client, {
      toolName: "show_dioramas",
      // Fewer than two pages, so that Next has to load more.
      args: { query: marker, limit: 5 },
    });
    const cards = view.getByRole("link", { name: marker });
    const previous = view.getByRole("button", { name: "Previous" });
    const next = view.getByRole("button", { name: "Next" });
    const expectShown = async (shown: string[]) => {
      await expect(cards).toHaveCount(shown.length);
      await Promise.all(
        shown.map(async (title, index) => expect(cards.nth(index)).toContainText(title)),
      );
    };
    await expectShown(titles.slice(0, 5));
    await expect(previous).toBeDisabled();

    await next.press("Enter");
    await expectShown(titles.slice(5));
    await expect(next).toBeDisabled();
    await expect(next).toBeFocused();
    await expect(view.getByText("6 of 6")).toBeVisible();

    await cards.first().click();
    await expect(diorama.getByRole("heading")).toBeVisible();
    await view.getByRole("navigation", { name: "Breadcrumb" }).getByText(appName).click();
    await expectShown(titles.slice(5));

    await previous.click();
    await expectShown(titles.slice(0, 5));
    await layout(view, "Grid").click();
    await expectShown(titles.slice(0, 2));
  },
);

test("in a chat, Refresh lists dioramas published since the list was shown", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const first = `First ${marker}`;
  const later = `Later ${marker}`;
  await publish(client, "<p>First</p>", first);

  const { view } = await showInHost(page, client, {
    toolName: "show_dioramas",
    args: { query: marker },
  });
  await expect(view.getByRole("link", { name: first })).toBeVisible();

  await publish(client, "<p>Later</p>", later);
  await expect(view.getByRole("link", { name: later })).toBeHidden();
  await view.getByRole("button", { name: "Refresh" }).click();
  await expect(view.getByRole("link", { name: later })).toBeVisible();
  await expect(view.getByRole("link", { name: first })).toBeVisible();
});

const publishInEachTab = async (mcp: McpClients, share: ShareDiorama) => {
  const [alices, bobs] = await Promise.all([mcp(alice), mcp(bob)]);
  const marker = crypto.randomUUID();
  const [named, everyones] = await Promise.all([
    publish(alices, "<p>Named</p>", `Named ${marker}`),
    publish(alices, "<p>Everyone's</p>", `Everyone's ${marker}`),
    publish(bobs, "<p>Own</p>", `Own ${marker}`),
  ]);
  const archived = await publish(bobs, "<p>Archived</p>", `Archived ${marker}`);
  await callTool(bobs, archivedStateSchema, "archive_diorama", { diorama_id: archived.id });
  await share(named.id, { people: { [bob]: "viewer" } });
  await share(everyones.id, { everyone: "viewer" });
  return { bobs, marker };
};

type InEachTab = "Own" | "Named" | "Everyone's" | "Archived";

const expectListed = async (scope: Scope, marker: string, kinds: InEachTab[]) => {
  const cards = scope.getByRole("link", { name: marker });
  await expect(cards).toHaveCount(kinds.length);
  await Promise.all(
    kinds.map(async (kind) =>
      expect(scope.getByRole("link", { name: `${kind} ${marker}` })).toBeVisible(),
    ),
  );
};

const changeTabsAndFilters = async (scope: Scope, marker: string) => {
  await expectListed(scope, marker, ["Named"]);
  await listTab(scope, "Owned by me").click();
  await expectListed(scope, marker, ["Own"]);
  await showStatus(scope, "Archived");
  await expectListed(scope, marker, ["Archived"]);
  await listTab(scope, "Everyone").click();
  await expect(scope.getByText(`No archived results for “${marker}” in Everyone`)).toBeVisible();
  await scope.getByRole("button", { name: "Archived: remove filter" }).click();
  await expectListed(scope, marker, ["Everyone's"]);
  await listTab(scope, "Home").click();
  await expectListed(scope, marker, ["Own", "Named"]);

  const search = scope.getByRole("searchbox", { name: "Search library" });
  await search.fill(`Everyone's ${marker}`);
  await scope.getByText(/^Search Everyone/).click();
  await expectListed(scope, marker, ["Everyone's"]);
  await expect(search).toHaveValue(`Everyone's ${marker}`);
};

test("the index's tabs keep the search and Archived, and each has a URL", async ({
  page,
  mcp,
  share,
}) => {
  const { marker } = await publishInEachTab(mcp, share);
  const sharedUrl = `${homeUrl}?q=${marker}&scope=shared`;
  await openSignedIn(page, sharedUrl, bob);
  await expect(listTab(page, "Shared with me")).toHaveAttribute("aria-current", "page");
  await expectHydrated(listTab(page, "Owned by me"));
  await markDocument(page);

  const search = page.getByRole("searchbox", { name: "Search library" });
  await listTab(page, "Owned by me").click();
  await expect(page).toHaveURL(`${homeUrl}?q=${marker}&scope=owned`);
  await search.fill(`own ${marker}`);
  const ownedUrl = `${homeUrl}?q=own+${marker}&scope=owned`;
  await expect(page).toHaveURL(ownedUrl);
  await page.goBack();
  await expect(page).toHaveURL(sharedUrl);
  await expectListed(page, marker, ["Named"]);
  await expect(search).toHaveValue(marker);
  await page.goForward();
  await expect(page).toHaveURL(ownedUrl);
  await expectListed(page, marker, ["Own"]);
  await page.goBack();

  await changeTabsAndFilters(page, marker);
  expect(await isSameDocument(page)).toBe(true);
});

test("in a chat, tabs keep the search and Archived", async ({ page, mcp, share }) => {
  const { bobs, marker } = await publishInEachTab(mcp, share);
  const { view } = await showInHost(page, bobs, {
    toolName: "show_dioramas",
    args: { query: marker, scope: "shared" },
  });
  await expect(listTab(view, "Shared with me")).toHaveAttribute("aria-current", "true");
  await changeTabsAndFilters(view, marker);
});

test("the open index follows what an agent publishes", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  await openSignedIn(page, `${homeUrl}?q=${marker}`, alice);
  await expect(page.getByText(`No results for “${marker}”`)).toBeVisible();
  await markDocument(page);

  const diorama = await publish(client, "<h1>First</h1>", `First ${marker}`);
  await expect(page.getByRole("link", { name: `First ${marker}` })).toBeVisible();
  await publishVersion(client, diorama, `<title>Renamed ${marker}</title>`);
  await expect(page.getByRole("link", { name: `Renamed ${marker}` })).toBeVisible();
  await expect(page.getByRole("link", { name: `First ${marker}` })).toBeHidden();
  expect(await isSameDocument(page)).toBe(true);
});

test("the open index follows what others share, and stop sharing", async ({ page, mcp, share }) => {
  const marker = crypto.randomUUID();
  const diorama = await publish(await mcp(alice), "<h1>Shared</h1>", `Shared ${marker}`);
  await openSignedIn(page, `${homeUrl}?q=${marker}`, bob);
  await expect(page.getByText(`No results for “${marker}”`)).toBeVisible();

  await share(diorama.id, { people: { [bob]: "viewer" } });
  await expect(page.getByRole("link", { name: `Shared ${marker}` })).toBeVisible();
  await share(diorama.id, {});
  await expect(page.getByRole("link", { name: `Shared ${marker}` })).toBeHidden();
});

test("a dialog opened from a card keeps its text while the index changes, even if its card goes", async ({
  page,
  context,
  mcp,
}) => {
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const edited = `Edited ${marker}`;
  const later = `Later ${marker}`;
  const diorama = await publish(client, "<h1>Edited</h1>", edited);
  await openSignedIn(page, `${homeUrl}?q=${marker}`, alice);
  await chooseFromMenu(page, edited, "Edit details…");
  const description = page.getByRole("dialog").getByRole("textbox", { name: "Description" });
  await description.fill("Not saved yet");
  const otherTab = await context.newPage();
  await otherTab.goto(page.url());

  await callTool(client, archivedStateSchema, "archive_diorama", { diorama_id: diorama.id });
  await publish(client, "<h1>Later</h1>", later);
  await expect(otherTab.getByRole("link", { name: later })).toBeVisible();
  await expect(description).toHaveValue("Not saved yet");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("link", { name: later })).toBeVisible();
  await expect(page.getByRole("link", { name: edited })).toBeHidden();
});

test("the library's pages lead both ways, and follow changes on the pages before them", async ({
  page,
  mcp,
}) => {
  test.slow();
  const client = await mcp(alice);
  const marker = crypto.randomUUID();
  const titleOf = (index: number) => `Page ${marker} no. ${index}`;
  for (let index = 1; index <= 49; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the list orders them by when they were published
    await publish(client, "<p>Page</p>", titleOf(index));
  }
  const cardOf = (index: number) => page.getByRole("link", { name: `${titleOf(index)} Version` });
  const cards = page.getByRole("link", { name: marker });
  const pages = page.getByRole("navigation", { name: "Pages" });
  await openSignedIn(page, `${homeUrl}?q=${marker}`, alice);
  await expect(cards).toHaveCount(48);
  await expect(pages.getByRole("button", { name: "Previous" })).toBeDisabled();

  await pages.getByRole("link", { name: "Next" }).click();
  await expect(cardOf(1)).toBeVisible();
  await expect(cards).toHaveCount(1);
  await expect(pages.getByRole("button", { name: "Next" })).toBeDisabled();
  await page.reload();
  await expect(cardOf(1)).toBeVisible();

  await publish(client, "<p>Page</p>", titleOf(50));
  await expect(cardOf(2)).toBeVisible();
  await expect(cards).toHaveCount(2);

  await pages.getByRole("link", { name: "Previous" }).click();
  await expect(cardOf(50)).toBeVisible();
  await expect(cards).toHaveCount(48);
});
