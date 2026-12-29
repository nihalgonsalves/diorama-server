import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";

export type Scope = Page | FrameLocator;

const choose = async (trigger: Locator, item: Locator) => {
  await trigger.click();
  await item.click();
};

/** Menus open in a portal: `within` only narrows down which card's button to press. */
export const chooseFromMenu = async (
  scope: Scope,
  title: string,
  name: string,
  within: Scope | Locator = scope,
) =>
  choose(
    within.getByRole("button", { name: `Actions for ${title}` }),
    scope.getByRole("menuitem", { name, exact: true }),
  );

export const chooseFromFilterMenu = async (
  scope: Scope,
  name: string,
  role: "menuitem" | "menuitemradio" = "menuitem",
) =>
  choose(
    scope.getByRole("button", { name: /^Filter/ }),
    scope.getByRole(role, { name, exact: true }),
  );

export const showStatus = async (scope: Scope, status: "Active" | "Archived") => {
  await chooseFromFilterMenu(scope, status, "menuitemradio");
  await expect(scope.getByRole("menu")).toHaveCount(0);
};

export const listTab = (scope: Scope, name: string | RegExp) =>
  scope
    .getByRole("navigation", { name: "Lists" })
    .getByRole("listitem")
    .filter({ hasText: name })
    .locator("a, button");
