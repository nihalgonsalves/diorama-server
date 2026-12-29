import { commentLimits } from "@diorama-server/protocol/comment-limits";
import {
  arrowKeyMoves,
  releasesGroupModifier,
  withGroupModifier,
  type MarkerAnchor,
  type ParentCommentsNotification,
  type PickingMove,
  type Rect,
} from "@diorama-server/protocol/runtime";

import {
  createMarkerResolver,
  describeElement,
  describeGroup,
  describeText,
  elementLabel,
  inDocumentOrder,
  isRoot,
  type ResolvedMarker,
  targetLabel,
} from "./anchors.ts";
import {
  elementsInBox,
  firstTarget,
  innerTarget,
  nextTarget,
  outerTarget,
  previousTarget,
  startsBox,
} from "./targets.ts";

type Target = Element | Range;
type TargetKind = "element" | "text";

const resolveBudgetMs = 8;

const yieldToBrowser = async () =>
  "scheduler" in globalThis && "yield" in scheduler
    ? scheduler.yield()
    : new Promise<void>((resolve) => {
        setTimeout(resolve);
      });

const overlayStyles = `
  .box {
    position: fixed;
    top: 0;
    left: 0;
    box-sizing: border-box;
    border: 2px solid #2f6fed;
    border-radius: 6px;
    background: rgb(47 111 237 / 0.08);
    pointer-events: none;
    transition-property: transform, width, height, border-color, background-color;
    transition-duration: 160ms;
    transition-timing-function: cubic-bezier(0.2, 0, 0, 1);
  }
  .box.text {
    border-color: #d97706;
    background: rgb(217 119 6 / 0.1);
  }
  .box.jump {
    transition: none;
  }
  .box[hidden] {
    display: none;
  }
  .part {
    transition: none;
  }
  .marquee {
    position: fixed;
    top: 0;
    left: 0;
    box-sizing: border-box;
    border: 1px dashed #2f6fed;
    background: rgb(47 111 237 / 0.08);
    pointer-events: none;
  }
  .marquee[hidden] {
    display: none;
  }
  .label {
    position: absolute;
    bottom: 100%;
    left: -2px;
    max-width: 320px;
    margin-bottom: 4px;
    padding: 1px 6px;
    overflow: hidden;
    border-radius: 4px;
    background: #2f6fed;
    color: white;
    font: 500 11px/1.5 system-ui, sans-serif;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .box.text .label {
    background: #d97706;
  }
  .box.below .label {
    top: 100%;
    bottom: auto;
    margin-top: 4px;
  }
  @media (prefers-reduced-motion: reduce) {
    .box {
      transition: none;
    }
  }
`;

const outlineInset = 2;

const place = (element: HTMLElement, rect: DOMRect, inset = 0) => {
  element.style.transform = `translate(${rect.left - inset}px, ${rect.top - inset}px)`;
  element.style.width = `${rect.width + inset * 2}px`;
  element.style.height = `${rect.height + inset * 2}px`;
};

/** The overlay lives in the top layer, in a closed shadow root, so page styles don't reach it. */
const createOverlay = () => {
  const host = document.createElement("diorama-comments");
  host.popover = "manual";
  host.style.cssText = [
    "position: fixed",
    "inset: 0",
    "width: auto",
    "height: auto",
    "margin: 0",
    "padding: 0",
    "border: 0",
    "background: transparent",
    "overflow: visible",
    "pointer-events: none",
  ]
    .map((declaration) => `${declaration} !important`)
    .join(";");
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = overlayStyles;
  const box = document.createElement("div");
  box.className = "box";
  box.hidden = true;
  const label = document.createElement("span");
  label.className = "label";
  box.append(label);
  const parts = document.createElement("div");
  const marquee = document.createElement("div");
  marquee.className = "marquee";
  marquee.hidden = true;
  root.append(style, box, parts, marquee);

  /** Attached while it shows anything, so the page keeps its top layer otherwise. */
  const sync = () => {
    const shown = box.hidden !== true || marquee.hidden !== true || parts.childElementCount > 0;
    if (shown && !host.isConnected) {
      document.documentElement.append(host);
      host.showPopover();
    } else if (!shown && host.isConnected) {
      host.remove();
    }
  };

  return {
    raise: () => {
      if (!host.isConnected) return;
      if (host.matches(":popover-open")) host.hidePopover();
      host.showPopover();
    },
    contains: (node: unknown) => node === host,
    outline: (rect: DOMRect, text: string, kind: TargetKind) => {
      box.classList.toggle("jump", box.hidden === true);
      box.classList.toggle("text", kind === "text");
      box.classList.toggle("below", rect.top < 24);
      place(box, rect, outlineInset);
      label.textContent = text;
      box.hidden = false;
      sync();
    },
    clear: () => {
      box.hidden = true;
      sync();
    },
    highlight: (targets: readonly { rect: DOMRect; kind: TargetKind }[]) => {
      while (parts.childElementCount > targets.length) parts.lastElementChild?.remove();
      while (parts.childElementCount < targets.length) {
        const part = document.createElement("div");
        part.className = "box part";
        parts.append(part);
      }
      for (const [index, { rect, kind }] of targets.entries()) {
        const part = parts.children[index];
        if (!(part instanceof HTMLElement)) continue;
        part.classList.toggle("text", kind === "text");
        place(part, rect, outlineInset);
      }
      sync();
    },
    marquee: (rect: DOMRect | undefined) => {
      marquee.hidden = rect === undefined;
      if (rect) place(marquee, rect);
      sync();
    },
  };
};

const toRect = (rect: DOMRect): Rect => ({
  x: rect.x,
  y: rect.y,
  width: rect.width,
  height: rect.height,
});

const markerPlacement = (target: Target): { rect: Rect; wholeRect?: Rect } => {
  const wholeRect = toRect(target.getBoundingClientRect());
  if (!(target instanceof Range)) return { rect: wholeRect };
  const [first, second] = target.getClientRects();
  return first && second ? { rect: toRect(first), wholeRect } : { rect: wholeRect };
};

const kindOf = (target: Target): TargetKind => (target instanceof Range ? "text" : "element");

const isPickable = (element: Element | null): element is Element =>
  element !== null && !isRoot(element);

const textSelection = () => {
  const selection = getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(selection.rangeCount - 1);
  return document.body.contains(range.commonAncestorContainer) ? range : undefined;
};

const blockedEvents = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "click",
  "dblclick",
  "auxclick",
  "submit",
] as const;

const sameRange = (a: Range, b: Range) =>
  a.compareBoundaryPoints(Range.START_TO_START, b) === 0 &&
  a.compareBoundaryPoints(Range.END_TO_END, b) === 0;
const boxThreshold = 4;

const boxTo = (from: { x: number; y: number }, event: MouseEvent) => {
  const left = Math.min(from.x, event.clientX);
  const top = Math.min(from.y, event.clientY);
  return new DOMRect(
    left,
    top,
    Math.max(from.x, event.clientX) - left,
    Math.max(from.y, event.clientY) - top,
  );
};

export const createCommentsRuntime = (post: (message: object) => void) => {
  const overlay = createOverlay();
  const notify = (method: string, params?: object) => {
    post({ method, ...(params === undefined ? {} : { params }) });
  };

  let picking = false;
  // A drag that picked text or drew a box still ends in a click, which mustn't reach the page.
  let swallowClicksUntil = 0;
  let picked: { targets: Target[]; label: string } | undefined;
  let hovered: Element | undefined;
  let markers: ResolvedMarker[] = [];
  let markerAnchors: { id: string; anchor: MarkerAnchor }[] = [];
  let highlighted: string | undefined;
  let members: Target[] = [];
  let finishOnRelease = false;
  let drag: { x: number; y: number; boxing: boolean } | undefined;

  const labelOf = (target: Target) => (target instanceof Range ? "Text" : elementLabel(target));
  const outline = (target: Target, label = labelOf(target)) => {
    overlay.outline(target.getBoundingClientRect(), label, kindOf(target));
  };

  let lastReported = "";
  let frame: number | undefined;
  const report = () => {
    frame = undefined;
    const [first, ...rest] = picked?.targets ?? [];
    const main = first ? { target: first, label: picked?.label } : hovered && { target: hovered };
    // Every rect is read before the overlay is written to, so layout runs once.
    const mainRect = main?.target.getBoundingClientRect();
    const outlined = [
      ...members,
      ...rest,
      ...(markers.find(({ id }) => id === highlighted)?.targets ?? []),
    ].map((target) => ({ rect: target.getBoundingClientRect(), kind: kindOf(target) }));
    const positions = {
      target: first && mainRect ? toRect(mainRect) : null,
      markers: markers.map(({ id, targets: [target], approximate, found }) => ({
        id,
        ...(target ? markerPlacement(target) : { rect: null }),
        approximate,
        ...(found === undefined ? {} : { found }),
      })),
    };
    if (main && mainRect) {
      overlay.outline(mainRect, main.label ?? labelOf(main.target), kindOf(main.target));
    }
    overlay.highlight(outlined);
    const serialised = JSON.stringify(positions);
    if (serialised === lastReported) return;
    lastReported = serialised;
    notify("diorama/comments/positions", positions);
  };
  const scheduleReport = () => {
    if (
      markers.length === 0 &&
      members.length === 0 &&
      !picked &&
      !hovered &&
      lastReported === ""
    ) {
      overlay.highlight([]);
      return;
    }
    frame ??= requestAnimationFrame(report);
  };

  let resolveTimer: ReturnType<typeof setTimeout> | undefined;
  const resolveAll = createMarkerResolver();
  let passes = 0;
  // A pass that ran out of time is followed by another, which reuses its results, unless a newer
  // pass has started meanwhile.
  const resolveMarkers = () => {
    passes += 1;
    const pass = resolveAll(markerAnchors, performance.now() + resolveBudgetMs);
    markers = pass.markers;
    if (pass.unfinished) {
      const continuing = passes;
      void yieldToBrowser().then(() => {
        if (passes === continuing) resolveMarkers();
      });
    }
    scheduleReport();
  };

  const isOverlayOnly = (record: MutationRecord) =>
    record.type === "childList" &&
    [...record.addedNodes, ...record.removedNodes].every((node) => overlay.contains(node));
  new MutationObserver((records) => {
    if (markerAnchors.length === 0 || records.every(isOverlayOnly)) return;
    clearTimeout(resolveTimer);
    resolveTimer = setTimeout(resolveMarkers, 200);
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  addEventListener("scroll", scheduleReport, { capture: true, passive: true });
  addEventListener("resize", scheduleReport, { passive: true });
  new ResizeObserver(scheduleReport).observe(document.documentElement);

  const finishPick = (
    targets: [Target, ...Target[]],
    anchor: object | undefined,
    label?: string,
  ) => {
    if (!anchor) return;
    const [first] = targets;
    picking = false;
    swallowClicksUntil = performance.now() + 500;
    picked = { targets, label: label ?? labelOf(first) };
    hovered = undefined;
    outline(first, picked.label);
    notify("diorama/comments/picked", { anchor, rect: toRect(first.getBoundingClientRect()) });
    scheduleReport();
  };

  const pickElement = (element: Element) => {
    finishPick([element], describeElement(element));
  };

  const pickText = (range: Range) => {
    finishPick([range], describeText(range));
  };

  const pickTargets = (targets: readonly Target[]) => {
    const [first, ...rest] = inDocumentOrder(targets);
    if (!first) return;
    if (rest.length === 0) {
      if (first instanceof Range) pickText(first);
      else pickElement(first);
      return;
    }
    const group = describeGroup([first, ...rest]);
    if (group.parts.length >= commentLimits.minGroupParts) {
      finishPick([first, ...rest], group, group.label);
    }
  };

  const announceGroup = (change: "added" | "removed" | "full", labels: string[] = []) => {
    notify("diorama/comments/grouped", {
      change,
      labels: labels.map((label) => label.slice(0, commentLimits.maxLabelLength)),
      count: members.length,
    });
  };

  const memberIndex = (target: Target) =>
    members.findIndex((member) =>
      member instanceof Range && target instanceof Range
        ? sameRange(member, target)
        : member === target,
    );
  const isMember = (target: Target) => memberIndex(target) !== -1;

  const clearMembers = () => {
    members = [];
    finishOnRelease = false;
    scheduleReport();
  };

  const addMembers = (targets: readonly Target[], byPointer: boolean) => {
    const labelled = targets.flatMap((target) => {
      const label = isMember(target) ? undefined : targetLabel(target);
      return label === undefined ? [] : [{ target, label }];
    });
    if (labelled.length === 0) return;
    const added = labelled.slice(0, commentLimits.maxGroupParts - members.length);
    if (added.length === 0) {
      announceGroup("full");
      return;
    }
    members.push(...added.map(({ target }) => target));
    if (byPointer) finishOnRelease = true;
    announceGroup(
      "added",
      added.map(({ label }) => label),
    );
    scheduleReport();
  };

  const toggleMember = (target: Target, byPointer: boolean) => {
    const index = memberIndex(target);
    if (index === -1) {
      addMembers([target], byPointer);
      return;
    }
    members.splice(index, 1);
    announceGroup("removed", [targetLabel(target) ?? "text"]);
    scheduleReport();
  };

  const finishMembers = () => {
    const chosen = members;
    clearMembers();
    pickTargets(chosen);
  };

  const hover = (element: Element | null) => {
    if (!isPickable(element) || overlay.contains(element)) {
      hovered = undefined;
      overlay.clear();
      return;
    }
    if (element === hovered) return;
    hovered = element;
    outline(element);
  };

  const moveTo = (element: Element) => {
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
    hover(element);
    notify("diorama/comments/highlighted", { label: elementLabel(element) });
  };

  const moves: Record<PickingMove, (from: Element) => Element | undefined> = {
    next: nextTarget,
    previous: previousTarget,
    outer: outerTarget,
    inner: innerTarget,
  };
  const move = (to: PickingMove) => {
    const next = hovered ? moves[to](hovered) : firstTarget();
    if (next) moveTo(next);
  };

  const finishOrPick = (target: Element | undefined) => {
    if (members.length > 0) finishMembers();
    else if (target) pickElement(target);
    else move("next");
  };

  const endDrag = () => {
    drag = undefined;
    overlay.marquee(undefined);
  };

  let listening: AbortController | undefined;

  const stopPicking = () => {
    listening?.abort();
    listening = undefined;
    if (picked?.targets.some((target) => target instanceof Range)) {
      getSelection()?.removeAllRanges();
    }
    picking = false;
    picked = undefined;
    hovered = undefined;
    endDrag();
    overlay.clear();
    clearMembers();
  };

  const onPointerDown = (event: PointerEvent) => {
    endDrag();
    if (!picking || event.pointerType !== "mouse" || event.button !== 0) return;
    if (startsBox(document.elementFromPoint(event.clientX, event.clientY))) {
      drag = { x: event.clientX, y: event.clientY, boxing: false };
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!picking) return;
    if (drag && (event.buttons & 1) !== 0) {
      if (!drag.boxing) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < boxThreshold) return;
        drag.boxing = true;
        hovered = undefined;
        overlay.clear();
        if (event.target instanceof Element) event.target.setPointerCapture(event.pointerId);
      }
      overlay.marquee(boxTo(drag, event));
      return;
    }
    if (event.buttons !== 0) return;
    hover(document.elementFromPoint(event.clientX, event.clientY));
  };

  const onPointerUp = (event: PointerEvent) => {
    const box = drag?.boxing ? boxTo(drag, event) : undefined;
    endDrag();
    if (!picking || !box) return;
    swallowClicksUntil = performance.now() + 500;
    const found = elementsInBox(box, commentLimits.maxGroupParts);
    if (found.length === 0) return;
    if (withGroupModifier(event)) {
      addMembers(found, true);
      return;
    }
    clearMembers();
    pickTargets(found);
  };

  const onSelectionChange = () => {
    if (!picking) return;
    const range = textSelection();
    if (range) outline(range);
  };

  const onMouseUp = (event: MouseEvent) => {
    // A double-click's second press selects a word its first click already chose around.
    if (!picking || event.detail > 1) return;
    const adding = withGroupModifier(event);
    // The selection settles after mouseup.
    setTimeout(() => {
      const range = picking ? textSelection()?.cloneRange() : undefined;
      if (!range) return;
      if (!adding) {
        pickText(range);
        return;
      }
      toggleMember(range, true);
      // So another range can be selected, rather than the browser's own multi-range selection.
      getSelection()?.removeAllRanges();
    });
  };

  const onClick = (event: MouseEvent) => {
    if (!picking || event.detail > 1 || performance.now() < swallowClicksUntil || textSelection()) {
      return;
    }
    const element = hovered ?? document.elementFromPoint(event.clientX, event.clientY);
    if (!isPickable(element)) return;
    if (withGroupModifier(event)) {
      toggleMember(element, true);
      return;
    }
    clearMembers();
    pickElement(element);
  };

  const onBlocked = (event: Event) => {
    const swallowed = event.type === "click" && performance.now() < swallowClicksUntil;
    if (!picking && !swallowed) return;
    event.stopImmediatePropagation();
    // A box's mousedown is prevented so focus stays put and images and links don't start a drag.
    if (
      swallowed ||
      ["click", "submit", "auxclick"].includes(event.type) ||
      (event.type === "mousedown" && drag)
    ) {
      event.preventDefault();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!picking) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      stopPicking();
      notify("diorama/comments/cancelled");
      return;
    }
    const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
    const to = arrowKeyMoves[event.key];
    if (to && !modified) {
      event.preventDefault();
      event.stopImmediatePropagation();
      move(to);
      return;
    }
    const target =
      hovered ?? (isPickable(document.activeElement) ? document.activeElement : undefined);
    if (event.key !== "Enter" || (!target && members.length === 0)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (withGroupModifier(event)) {
      if (target) toggleMember(target, false);
    } else {
      finishOrPick(target);
    }
  };

  const release = () => {
    if (finishOnRelease && members.length > 0) finishMembers();
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (picking && releasesGroupModifier(event)) release();
  };

  const onFocusIn = (event: FocusEvent) => {
    if (picking && event.target instanceof Element) hover(event.target);
  };

  const startPicking = (keyboard: boolean) => {
    if (picking) return;
    listening?.abort();
    listening = new AbortController();
    picking = true;
    picked = undefined;
    // Only the gesture that ended the last pick or box is swallowed, not the first of this one.
    swallowClicksUntil = 0;
    overlay.raise();
    // Until picking stops, so the click after a pick is swallowed too.
    const options = { capture: true, signal: listening.signal };
    // Before `onBlocked`, which stops these reaching later listeners.
    document.addEventListener("pointerdown", onPointerDown, options);
    document.addEventListener("pointerup", onPointerUp, options);
    document.addEventListener("pointercancel", endDrag, options);
    document.addEventListener("pointermove", onPointerMove, options);
    document.addEventListener("mouseup", onMouseUp, options);
    document.addEventListener("click", onClick, options);
    document.addEventListener("selectionchange", onSelectionChange, options);
    document.addEventListener("keydown", onKeyDown, options);
    document.addEventListener("focusin", onFocusIn, options);
    document.addEventListener("keyup", onKeyUp, options);
    // The modifier's release may never arrive.
    addEventListener("blur", clearMembers, { signal: listening.signal });
    for (const type of blockedEvents) document.addEventListener(type, onBlocked, options);
    const focused = isPickable(document.activeElement) ? document.activeElement : undefined;
    if (!keyboard) {
      if (focused) hover(focused);
      return;
    }
    const start = focused ?? firstTarget();
    if (start) moveTo(start);
  };

  const reveal = (id: string) => {
    const [target] = markers.find((marker) => marker.id === id)?.targets ?? [];
    if (!target) return;
    const element = target instanceof Range ? target.startContainer.parentElement : target;
    element?.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  };

  return (message: ParentCommentsNotification) => {
    switch (message.method) {
      case "diorama/comments/pick":
        if (message.params.active) startPicking(message.params.keyboard === true);
        else stopPicking();
        break;
      case "diorama/comments/markers":
        markerAnchors = message.params.markers;
        resolveMarkers();
        break;
      case "diorama/comments/reveal":
        reveal(message.params.id);
        break;
      case "diorama/comments/highlight":
        highlighted = message.params?.id;
        scheduleReport();
        break;
      case "diorama/comments/move":
        if (picking) move(message.params.to);
        break;
      case "diorama/comments/choose":
        if (!picking) break;
        switch (message.params.choice) {
          case "finish":
            finishOrPick(hovered);
            break;
          case "toggle":
            if (hovered) toggleMember(hovered, false);
            else move("next");
            break;
          case "release":
            release();
            break;
          case "clear":
            clearMembers();
            break;
        }
        break;
    }
  };
};
