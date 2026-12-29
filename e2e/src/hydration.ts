import type { Locator } from "@playwright/test";

import { expect } from "./fixtures.ts";

/** Until React hydrates a link, it loads a new document. */
export const expectHydrated = async (link: Locator) => {
  await expect
    .poll(async () =>
      link.evaluate((element) =>
        Object.keys(element).some((key) => key.startsWith("__reactProps")),
      ),
    )
    .toBe(true);
};
