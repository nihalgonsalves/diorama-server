import { expect, type Locator } from "@playwright/test";

/** Clicks from inside the page: a stall between Playwright's own clicks can last long enough to make the target ready. */
export const expectToIgnoreFastClicks = async (target: Locator) => {
  const staysDisabled = await target.evaluate(async (element: HTMLElement) => {
    window.dispatchEvent(new FocusEvent("focus"));
    for (let click = 0; click < 8; click += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the clicks follow each other
      await new Promise((resolve) => {
        setTimeout(resolve, 200);
      });
      element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      element.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      element.click();
    }
    return element.matches(":disabled, [aria-disabled='true']");
  });
  expect(staysDisabled).toBe(true);
};
