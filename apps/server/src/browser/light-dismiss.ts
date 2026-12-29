/**
 * Light dismiss only sees clicks in the popover's own document, never in a frame's. A click in a
 * frame moves focus into it, so that closes open `auto` popovers instead.
 */
export const lightDismissOnFrameFocus = () => {
  addEventListener("blur", () => {
    // Some browsers move `activeElement` to the frame only after `blur`.
    setTimeout(() => {
      if (!(document.activeElement instanceof HTMLIFrameElement)) return;
      for (const popover of document.querySelectorAll<HTMLElement>(
        ":is([popover=''], [popover='auto']):popover-open",
      )) {
        popover.hidePopover();
      }
    });
  });
};
