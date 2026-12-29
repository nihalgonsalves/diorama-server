import { expect, it } from "vitest";

import { loadSamplePages } from "./sample-pages.ts";

it("loads every sample page, which checks that each is publishable", async () => {
  expect((await loadSamplePages()).length).toBeGreaterThan(0);
});
