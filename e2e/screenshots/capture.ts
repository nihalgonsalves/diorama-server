import { fileURLToPath } from "node:url";

import type { Page } from "@playwright/test";
import sharp from "sharp";

import { appName } from "../src/app-name.ts";

const imagesDir = new URL("../../apps/server/src/assets/screenshots/", import.meta.url);

export const colorSchemes = ["light", "dark"] as const;

export const showDefaultAppName = async (page: Page) => {
  const shown = page.getByText(appName, { exact: true });
  await shown.evaluate((element) => {
    element.textContent = "Diorama";
  });
};

export const capture = async (
  page: Page,
  name: "chat" | "overview" | "comments" | "library" | "devices",
  clip?: { x: number; y: number; width: number; height: number },
) => {
  for (const colorScheme of colorSchemes) {
    /* oxlint-disable no-await-in-loop -- one page, in one colour scheme at a time */
    await page.emulateMedia({ colorScheme });
    await page.evaluate(async () =>
      Promise.all([...document.images].map(async (image) => image.decode())),
    );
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
