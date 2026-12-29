const bottomOf = (element: Element): number => {
  const rect = element.getBoundingClientRect();
  if (rect.height === 0) return Math.max(0, ...[...element.children].map(bottomOf));
  const hidden = element.scrollHeight - element.clientHeight;
  const margin = Number.parseFloat(getComputedStyle(element).marginBottom) || 0;
  return Math.max(rect.top + window.scrollY, 0) + rect.height + hidden + margin;
};

/** Like ext-apps' `max-content` measurement, which leaves out the top layer and fixed popups. */
const contentHeight = () => {
  const root = document.documentElement;
  const height = root.style.height;
  root.style.height = "max-content";
  const measured = root.getBoundingClientRect().height;
  root.style.height = height;
  return measured;
};

/**
 * Replaces ext-apps' `autoResize`: hosts size inline views by what they report, so open overlays
 * count too, or hosts would clip them. Overlays are open native popovers and whatever is portalled
 * into `body` (Base UI's menus and dialogs). While any is open the height only grows, so overlays
 * that flip as the view grows can't make it oscillate.
 */
export const reportViewSize = (
  send: (size: { width: number; height: number }) => void,
  signal: AbortSignal,
) => {
  const overlays = new Set<Element>();
  let content = 0;
  let contentChanged = true;
  let height = 0;
  let sent = { width: 0, height: 0 };
  let scheduled = false;

  const measure = () => {
    scheduled = false;
    if (signal.aborted) return;
    // Popovers removed while open never send a closing `toggle`.
    for (const overlay of overlays) {
      const closed = overlay.hasAttribute("popover") && !overlay.matches(":popover-open");
      if (!overlay.isConnected || closed) overlays.delete(overlay);
    }
    if (contentChanged) {
      content = contentHeight();
      contentChanged = false;
    }
    const needed = Math.max(content, ...[...overlays].map(bottomOf));
    height = overlays.size === 0 ? needed : Math.max(height, needed);
    const size = { width: Math.ceil(window.innerWidth), height: Math.ceil(height) };
    if (size.width === sent.width && size.height === sent.height) return;
    sent = size;
    send(size);
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(measure);
  };

  const flow = new ResizeObserver(() => {
    contentChanged = true;
    schedule();
  });
  flow.observe(document.documentElement);
  flow.observe(document.body);

  // Open overlays grow (new replies, typing) and move once placed (Base UI sets `style`).
  const overlayResizes = new ResizeObserver(schedule);
  const overlayMoves = new MutationObserver(schedule);
  const watchOverlays = () => {
    overlayResizes.disconnect();
    overlayMoves.disconnect();
    for (const overlay of overlays) {
      // Portal roots have no size of their own: their children do.
      for (const sized of [overlay, ...overlay.children]) overlayResizes.observe(sized);
      overlayMoves.observe(overlay, { childList: true, subtree: true, attributeFilter: ["style"] });
    }
    schedule();
  };

  document.addEventListener(
    "toggle",
    (event) => {
      if (!(event instanceof ToggleEvent) || !(event.target instanceof Element)) return;
      if (event.newState === "open") overlays.add(event.target);
      else overlays.delete(event.target);
      watchOverlays();
    },
    { capture: true, signal },
  );
  const portals = new MutationObserver((records) => {
    for (const { addedNodes, removedNodes } of records) {
      for (const node of addedNodes) if (node instanceof Element) overlays.add(node);
      for (const node of removedNodes) if (node instanceof Element) overlays.delete(node);
    }
    watchOverlays();
  });
  portals.observe(document.body, { childList: true });

  signal.addEventListener("abort", () => {
    for (const observer of [flow, overlayResizes, overlayMoves, portals]) observer.disconnect();
  });
  schedule();
};
