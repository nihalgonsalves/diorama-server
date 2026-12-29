import type { Scope } from "./menus.ts";

export const openThreadFromList = async (scope: Scope, name: RegExp) => {
  await scope.getByRole("button", { name: /^Comments: \d+ open/ }).click();
  // Until Chromium draws the list over the page's frame, clicks there still go to the frame.
  await scope.getByRole("button", { name }).press("Enter");
};
