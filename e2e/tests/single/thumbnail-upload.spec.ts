import type { Page } from "@playwright/test";

import { alice, expect, test } from "../../src/fixtures.ts";
import { publish } from "../../src/mcp.ts";
import { chooseFromMenu } from "../../src/menus.ts";
import { signIn } from "../../src/sign-in.ts";
import { homeUrl } from "../../src/stack.ts";

const square = (colour: string) => ({
  name: "square.svg",
  mimeType: "image/svg+xml",
  buffer: Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="2000"><rect width="2000" height="2000" fill="${colour}"/></svg>`,
  ),
});

const openDetails = async (page: Page, title: string) => {
  await chooseFromMenu(page, title, "Edit details…");
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  const choose = async (button: string, file: ReturnType<typeof square>) => {
    const choosing = page.waitForEvent("filechooser");
    await dialog.getByRole("button", { name: button }).click();
    await (await choosing).setFiles(file);
  };
  const drop = async ({ name, mimeType, buffer }: ReturnType<typeof square>) => {
    const dataTransfer = await page.evaluateHandle(
      ([content, fileName, type]) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([content], fileName, { type }));
        return transfer;
      },
      [buffer.toString(), name, mimeType] as const,
    );
    const keepsBrowserFromOpening = async (buttonName: string) =>
      dialog.getByRole("button", { name: buttonName }).evaluate((target, transfer) => {
        const event = new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        });
        return !target.dispatchEvent(event);
      }, dataTransfer);
    expect(await keepsBrowserFromOpening("Cancel")).toBe(true);
    expect(await keepsBrowserFromOpening("Replace…")).toBe(true);
    const replace = dialog.getByRole("button", { name: "Replace…" });
    const image = dialog.locator("img");
    const shown = await image.getAttribute("src");
    await replace.dispatchEvent("drop", { dataTransfer });
    await expect(image).not.toHaveAttribute("src", shown ?? "");
  };
  const save = async () => {
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
  };
  return { dialog, choose, drop, save };
};

test("the owner adds, replaces and removes a diorama's image", async ({ page, mcp }) => {
  const title = `Pictured ${crypto.randomUUID()}`;
  await publish(await mcp(alice), "<h1>Pictured</h1>", title);
  await page.goto(`${homeUrl}?q=${encodeURIComponent(title)}`);
  await signIn(page, alice);
  const thumbnail = page.getByRole("link", { name: title }).locator("img");
  const loadedSize = async () =>
    thumbnail.evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await expect(thumbnail).toHaveCount(0);

  const adding = await openDetails(page, title);
  await adding.choose("Choose image…", {
    name: "notes.png",
    mimeType: "image/png",
    buffer: Buffer.from("not an image"),
  });
  await expect(adding.dialog.getByRole("alert")).toHaveText(
    "That file can’t be used as the image.",
  );
  await adding.choose("Choose image…", square("teal"));
  await expect(adding.dialog.getByRole("alert")).toBeHidden();
  await expect(adding.dialog.getByRole("button", { name: "Remove" })).toBeVisible();
  await adding.save();
  await expect(thumbnail).toBeVisible();
  expect(await loadedSize()).toEqual([630, 630]);
  const firstUrl = await thumbnail.getAttribute("src");

  const replacing = await openDetails(page, title);
  await replacing.drop(square("tomato"));
  await replacing.save();
  await expect(thumbnail).not.toHaveAttribute("src", firstUrl ?? "");
  expect(await loadedSize()).toEqual([630, 630]);

  const removing = await openDetails(page, title);
  await removing.dialog.getByRole("button", { name: "Remove" }).click();
  await removing.save();
  await expect(thumbnail).toHaveCount(0);
});
