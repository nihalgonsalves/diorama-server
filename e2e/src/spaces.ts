import type { Page } from "@playwright/test";

import { expect } from "./fixtures.ts";

export const startCreatingSpace = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "New space" }).click();
  const creating = page.getByRole("dialog", { name: "New space" });
  await creating.getByRole("textbox", { name: "Name" }).fill(name);
  return creating;
};

/** For the library, which opens the new space. */
export const createSpace = async (page: Page, name: string, group?: string) => {
  const creating = await startCreatingSpace(page, name);
  if (group !== undefined) {
    await creating.getByRole("radio", { name: group, exact: true }).check();
  }
  await creating.getByRole("button", { name: "Create space" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
};
