import { ignoredElements, isRoot } from "./anchors.ts";

const controls = "img, svg, video, audio, canvas, iframe, picture, input, select, textarea, button";

const isInline = (element: Element) => {
  const { display } = getComputedStyle(element);
  return display.startsWith("inline") || display === "contents";
};

const holdsText = (element: Element): boolean =>
  [...element.childNodes].some((node) =>
    node instanceof Text
      ? node.data.trim() !== ""
      : node instanceof Element && !node.matches(controls) && isInline(node) && holdsText(node),
  );

const isShown = (element: Element) =>
  !ignoredElements.has(element.localName) && element.checkVisibility();

const isStop = (element: Element) =>
  element.matches(controls) || (!isInline(element) && holdsText(element));

const stops = function* (
  from: Element | undefined,
  direction: "next" | "previous",
): Generator<Element, undefined> {
  // Rejecting a node skips its subtree: hidden content and the insides of controls are never walked.
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      if (!(node instanceof Element) || !isShown(node) || node.parentElement?.matches(controls)) {
        return NodeFilter.FILTER_REJECT;
      }
      return isStop(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  if (from) walker.currentNode = from;
  const advance = () => (direction === "next" ? walker.nextNode() : walker.previousNode());
  for (let node = advance(); node instanceof Element; node = advance()) yield node;
  return undefined;
};

export const firstTarget = () => {
  let first: Element | undefined;
  for (const stop of stops(undefined, "next")) {
    first ??= stop;
    if (stop.getBoundingClientRect().bottom > 0) return stop;
  }
  return first;
};

/** From inside a control, such as a hovered `<span>` in a `<button>`, the walk starts at the control. */
const startOf = (from: Element) => from.parentElement?.closest(controls) ?? from;

export const nextTarget = (from: Element) => stops(startOf(from), "next").next().value;

export const previousTarget = (from: Element) => stops(startOf(from), "previous").next().value;

export const outerTarget = (from: Element) => {
  for (
    let element = from.parentElement;
    element && !isRoot(element);
    element = element.parentElement
  ) {
    if (isShown(element)) return element;
  }
  return undefined;
};

export const innerTarget = (from: Element) =>
  from.matches(controls) ? undefined : [...from.children].find(isShown);

export const startsBox = (element: Element | null) =>
  element === null || element.matches(controls) || !holdsText(element);

const mostlyInside = 0.8;

const shareInside = (box: DOMRect, rect: DOMRect) => {
  const width = Math.min(box.right, rect.right) - Math.max(box.left, rect.left);
  const height = Math.min(box.bottom, rect.bottom) - Math.max(box.top, rect.top);
  const area = rect.width * rect.height;
  return width <= 0 || height <= 0 || area === 0 ? 0 : (width * height) / area;
};

const centreInside = (box: DOMRect, rect: DOMRect) => {
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
};

/**
 * The outermost elements a box mostly covers, and elements without children whose centre it
 * holds, in document order. A container the box only partly covers is skipped for what's inside
 * it, so a box over two of three cards picks the cards, not their row.
 */
export const elementsInBox = (box: DOMRect, limit: number) => {
  const found: Element[] = [];
  const visit = (element: Element) => {
    if (found.length >= limit || !isShown(element)) return;
    const rect = element.getBoundingClientRect();
    if (
      !isRoot(element) &&
      (shareInside(box, rect) >= mostlyInside ||
        (element.childElementCount === 0 &&
          rect.width > 0 &&
          rect.height > 0 &&
          centreInside(box, rect)))
    ) {
      found.push(element);
      return;
    }
    if (element.matches(controls)) return;
    for (const child of element.children) visit(child);
  };
  visit(document.body);
  return found;
};
