import { fileURLToPath } from "node:url";

import type { Page } from "@playwright/test";
import sharp from "sharp";

import { appName } from "../src/app-name.ts";

const imagesDir = new URL("../../apps/server/src/assets/screenshots/", import.meta.url);

export const showDefaultAppName = async (page: Page) => {
  const shown = page.getByText(appName, { exact: true });
  await shown.evaluate((element) => {
    element.textContent = "Diorama";
  });
};

export const capture = async (
  page: Page,
  name: "chat" | "overview" | "comments" | "library",
  clip?: { x: number; y: number; width: number; height: number },
) => {
  for (const colorScheme of ["light", "dark"] as const) {
    /* oxlint-disable no-await-in-loop -- one page, in one colour scheme at a time */
    await page.emulateMedia({ colorScheme });
    const screenshot = await page.screenshot({
      animations: "disabled",
      ...(clip && { clip }),
    });
    await sharp(screenshot)
      .webp({ lossless: true, effort: 6 })
      .toFile(fileURLToPath(new URL(`${name}-${colorScheme}.webp`, imagesDir)));
    /* oxlint-enable no-await-in-loop */
  }
};
