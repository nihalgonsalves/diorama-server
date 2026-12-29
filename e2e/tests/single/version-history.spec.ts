import type { Locator } from "@playwright/test";

import { alice, bob, expect, test } from "../../src/fixtures.ts";
import { publish, publishVersion } from "../../src/mcp.ts";
import { chooseFromMenu } from "../../src/menus.ts";
import { guardedPage } from "../../src/pages.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { versionUrl } from "../../src/stack.ts";

const versionsOnFirstPage = 20;

const versionsIn = (dialog: Locator) =>
  dialog.getByRole("list", { name: "Versions" }).getByRole("button", { name: /^Version/ });

test("restoring from the history publishes the old version, which the open page follows", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `History ${crypto.randomUUID()}`;
  const first = await publish(client, "<h1>First</h1>", title);
  let latest = first;
  for (let number = 2; number <= versionsOnFirstPage + 1; number += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one publish after another
    ({ diorama: latest } = await publishVersion(
      client,
      latest,
      `<title>${title}</title><h1>Version ${number}</h1>`,
    ));
  }
  await openSignedIn(page, first.url, alice);
  const heading = page.frameLocator("#page").getByRole("heading");
  await expect(heading).toHaveText("Version 21");

  await chooseFromMenu(page, title, "Version history…");
  const dialog = page.getByRole("dialog", { name: "Version history" });
  const versions = versionsIn(dialog);
  await expect(versions).toHaveCount(versionsOnFirstPage);
  await dialog.getByRole("button", { name: "Show older versions" }).click();
  await expect(versions).toHaveCount(versionsOnFirstPage + 1);
  await dialog.getByRole("button", { name: "Restore version 1", exact: true }).click();
  const confirmation = dialog.getByRole("group", { name: "Restore version 1?" });
  await expect(confirmation).toContainText("Page data stays as it is.");

  await publishVersion(client, latest, `<title>${title}</title><h1>Meanwhile</h1>`);
  await expect(page.getByText(/^Version 22 Latest/)).toBeVisible();
  await confirmation.getByRole("button", { name: "Restore version 1" }).click();
  await expect(confirmation.getByRole("alert")).toContainText("Someone published a newer version");
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(
    dialog.getByRole("button", { name: "Restore version 1", exact: true }),
  ).toBeFocused();
  await expect(heading).toHaveText("Version 21");

  await dialog.getByRole("button", { name: "Restore version 2", exact: true }).click();
  await dialog
    .getByRole("group", { name: "Restore version 2?" })
    .getByRole("button", { name: "Restore version 2" })
    .click();
  await expect(heading).toHaveText("Version 2");
  await expect(dialog).toBeHidden();
  await expect(page.getByText("is available")).toBeHidden();
});

test("restoring from an old version's URL opens the new version", async ({ page, mcp }) => {
  const client = await mcp(alice);
  const title = `Pinned ${crypto.randomUUID()}`;
  const first = await publish(client, "<h1>First</h1>", title);
  await publishVersion(client, first, `<title>${title}</title><h1>Second</h1>`);
  await openSignedIn(page, versionUrl(first), alice);

  await chooseFromMenu(page, title, "Version history…");
  await page.getByRole("button", { name: "Restore version 1", exact: true }).click();
  await page
    .getByRole("group", { name: "Restore version 1?" })
    .getByRole("button", { name: "Restore version 1" })
    .click();

  await expect(page).toHaveURL(first.url);
  await expect(page.frameLocator("#page").getByRole("heading")).toHaveText("First");
});

test("restoring from an old version's URL keeps a page with unsaved input", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `Guarded ${crypto.randomUUID()}`;
  const first = await publish(client, guardedPage("First", "returnValue"), title);
  await publishVersion(client, first, `<title>${title}</title><h1>Second</h1>`);
  await openSignedIn(page, versionUrl(first), alice);
  const draft = page.frameLocator("#page").getByLabel("Draft");
  await draft.fill("unsaved");

  await chooseFromMenu(page, title, "Version history…");
  await page.getByRole("button", { name: "Restore version 1", exact: true }).click();
  await page
    .getByRole("group", { name: "Restore version 1?" })
    .getByRole("button", { name: "Restore version 1" })
    .click();

  await expect(page.getByText("Version 3 is available.")).toBeVisible();
  await expect(draft).toHaveValue("unsaved");
});

test("a viewer opens earlier versions from the history, and can't restore them", async ({
  page,
  mcp,
  share,
}) => {
  const [client] = await Promise.all([mcp(alice), mcp(bob)]);
  const title = `Viewed ${crypto.randomUUID()}`;
  const first = await publish(client, "<h1>First</h1>", title);
  const { diorama: second } = await publishVersion(
    client,
    first,
    `<title>${title}</title><h1>Second</h1>`,
  );
  await share(first.id, { people: { [bob]: "viewer" } });
  await openSignedIn(page, first.url, bob);

  await chooseFromMenu(page, title, "Version history…");
  const dialog = page.getByRole("dialog", { name: "Version history" });
  const versions = versionsIn(dialog);
  await expect(versions).toHaveText([/^Version 2 Latest/, /^Version 1\s+Published/]);
  await expect(dialog.getByRole("button", { name: /Restore/ })).toHaveCount(0);

  await publishVersion(client, second, `<title>${title}</title><h1>Third</h1>`);
  await expect(versions).toHaveText([
    /^Version 3 Latest/,
    /^Version 2\s+Viewing/,
    /^Version 1\s+Published/,
  ]);
  await versions.last().click();
  const heading = page.frameLocator("#page").getByRole("heading");
  await expect(heading).toHaveText("First");
  await expect(dialog).toBeHidden();

  await chooseFromMenu(page, title, "Version history…");
  await expect(versions.last()).toHaveAttribute("aria-current", "true");
  await versions.first().click();
  await expect(heading).toHaveText("Third");
  await expect(page).toHaveURL(first.url);
});

test("choosing the latest version from its own URL goes back to following", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const title = `Following ${crypto.randomUUID()}`;
  const first = await publish(client, "<h1>First</h1>", title);
  const { diorama: second } = await publishVersion(
    client,
    first,
    `<title>${title}</title><h1>Second</h1>`,
  );
  await openSignedIn(page, versionUrl(second), alice);

  await chooseFromMenu(page, title, "Version history…");
  await page.getByRole("button", { name: /^Version 2 Latest/ }).click();
  await expect(page).toHaveURL(first.url);
  await publishVersion(client, second, `<title>${title}</title><h1>Third</h1>`);
  await expect(page.frameLocator("#page").getByRole("heading")).toHaveText("Third");
});
