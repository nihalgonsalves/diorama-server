import type { Locator } from "@playwright/test";

import { expect } from "./fixtures.ts";

/** Playwright doesn't retry an assertion whose frame is replaced while it runs. */
export const expectTextInReplacedFrame = async (locator: Locator, text: string) => {
  await expect(async () => {
    await expect(locator).toHaveText(text);
  }).toPass({ timeout: 10_000 });
};
