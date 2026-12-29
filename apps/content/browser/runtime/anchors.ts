import { commentLimits } from "@diorama-server/protocol/comment-limits";
import type { MarkerAnchor, MarkerTarget } from "@diorama-server/protocol/runtime";

import { createQuoteMatcher, deferred, isBlank, normalizeSpaces } from "./quote-match.ts";

const contextLength = 32;
const maxElementQuote = 200;
export const ignoredElements = new Set(["script", "style", "noscript", "template"]);

type TextIndex = { text: string; nodes: { node: Text; start: number }[] };

const textNodes = function* (root: Node) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      ignoredElements.has(node.parentElement?.localName ?? "")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) yield node;
  }
};

const indexText = (): TextIndex => {
  const nodes: TextIndex["nodes"] = [];
  let text = "";
  for (const node of textNodes(document.body)) {
    nodes.push({ node, start: text.length });
    text += node.data;
  }
  return { text, nodes };
};

const offsetAt = (index: TextIndex, container: Node, offset: number) => {
  if (container instanceof Text) {
    const entry = index.nodes.find(({ node }) => node === container);
    if (entry) return entry.start + offset;
  }
  const point = document.createRange();
  point.setStart(container, offset);
  const after = index.nodes.find(({ node }) => point.comparePoint(node, 0) >= 0);
  return after?.start ?? index.text.length;
};

const boundaryAt = (index: TextIndex, offset: number) => {
  let low = 0;
  let high = index.nodes.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((index.nodes[middle]?.start ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  const entry = index.nodes[low];
  return entry && { node: entry.node, offset: Math.min(offset - entry.start, entry.node.length) };
};

const rangeBetween = (index: TextIndex, start: number, end: number) => {
  const from = boundaryAt(index, start);
  const to = boundaryAt(index, end);
  if (!from || !to) return undefined;
  const range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
};

const collapse = (text: string) => normalizeSpaces(text).trim();

const truncate = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

const quoteOf = (index: TextIndex, range: Range, maxLength: number) => {
  const start = offsetAt(index, range.startContainer, range.startOffset);
  const end = Math.min(offsetAt(index, range.endContainer, range.endOffset), start + maxLength);
  return {
    quote: {
      exact: index.text.slice(start, end),
      prefix: index.text.slice(Math.max(0, start - contextLength), start),
      suffix: index.text.slice(end, end + contextLength),
    },
    position: { start, end: Math.max(start, end) },
  };
};

const selectorOf = (element: Element) => {
  const segments: string[] = [];
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (current.id !== "") {
      const byId = `#${CSS.escape(current.id)}`;
      if (document.querySelectorAll(byId).length === 1) {
        segments.unshift(byId);
        break;
      }
    }
    const tag = current.localName;
    if (tag === "html") break;
    if (tag === "body") {
      segments.unshift("body");
      break;
    }
    let position = 1;
    for (
      let sibling = current.previousElementSibling;
      sibling;
      sibling = sibling.previousElementSibling
    ) {
      if (sibling.localName === tag) position += 1;
    }
    segments.unshift(`${CSS.escape(tag)}:nth-of-type(${position})`);
  }
  const selector = segments.join(" > ");
  return selector.length <= commentLimits.maxSelectorLength ? selector : undefined;
};

export const elementLabel = (element: Element) => {
  const text = truncate(collapse(element.textContent), 40);
  const id = element.id === "" ? "" : `#${element.id}`;
  return truncate(
    `${element.localName}${id}${text === "" ? "" : ` "${text}"`}`,
    commentLimits.maxLabelLength,
  );
};

const elementPart = (index: TextIndex, element: Element) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  const selector = selectorOf(element);
  return {
    kind: "element" as const,
    ...(selector === undefined ? {} : { selector }),
    ...quoteOf(index, range, maxElementQuote),
  };
};

const textLabel = (text: string) => {
  const label = truncate(collapse(text), 60);
  return label === "" ? undefined : `"${label}"`;
};

export const targetLabel = (target: Element | Range) =>
  target instanceof Range ? textLabel(target.toString()) : elementLabel(target);

const textPart = (index: TextIndex, range: Range, maxLength: number) => {
  const described = quoteOf(index, range, maxLength);
  const label = textLabel(described.quote.exact);
  return label === undefined ? undefined : { part: { kind: "text" as const, ...described }, label };
};

export const describeElement = (element: Element) => ({
  ...elementPart(indexText(), element),
  label: elementLabel(element),
});

export const describeText = (range: Range) => {
  const described = textPart(indexText(), range, commentLimits.maxQuoteLength);
  return described && { ...described.part, label: described.label };
};

const counted = (count: number, noun: string) =>
  count === 0 ? [] : [`${count} ${noun}${count === 1 ? "" : "s"}`];

export const describeGroup = (targets: readonly (Element | Range)[]) => {
  const index = indexText();
  type Part = ReturnType<typeof elementPart> | NonNullable<ReturnType<typeof textPart>>["part"];
  const described = targets.flatMap((target): { part: Part; label: string }[] => {
    if (target instanceof Element) {
      return [{ part: elementPart(index, target), label: elementLabel(target) }];
    }
    const text = textPart(index, target, commentLimits.maxPartQuoteLength);
    return text ? [text] : [];
  });
  const elements = described.filter(({ part }) => part.kind === "element").length;
  const kinds = [
    ...counted(elements, "element"),
    ...counted(described.length - elements, "text"),
  ].join(" and ");
  return {
    kind: "group" as const,
    label: truncate(
      `${kinds}: ${described.map(({ label }) => label).join(", ")}`,
      commentLimits.maxLabelLength,
    ),
    parts: described.map(({ part }) => part),
  };
};

const bySelector = (selector: string | undefined) => {
  if (selector === undefined) return undefined;
  try {
    return document.querySelector(selector) ?? undefined;
  } catch {
    return undefined;
  }
};

/** An element's quote is the start of its text, so a selector hit that doesn't start with it moved. */
const startsWithQuote = (element: Element, exact: string) => {
  const expected = collapse(exact);
  let text = "";
  for (const node of textNodes(element)) {
    text += node.data;
    if (collapse(text).length >= expected.length) break;
  }
  return collapse(text).startsWith(expected);
};

export const isRoot = (element: Element) =>
  element === document.documentElement || element === document.body;

const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);

const elementAround = (range: Range) =>
  [elementOf(range.commonAncestorContainer), elementOf(range.startContainer)].find(
    (element) => element !== null && !isRoot(element),
  ) ?? undefined;

type Target = Element | Range;
export type ResolvedMarker = {
  id: string;
  targets: Target[];
  approximate: boolean;
  found?: number;
};

const isConnected = (target: Target) =>
  (target instanceof Range ? target.startContainer : target).isConnected;

const rangeOf = (target: Target) => {
  if (target instanceof Range) return target;
  const range = document.createRange();
  range.selectNode(target);
  return range;
};

export const inDocumentOrder = (targets: readonly Target[]) =>
  targets.length < 2
    ? [...targets]
    : targets
        .map((target) => ({ target, range: rangeOf(target) }))
        .toSorted((a, b) => a.range.compareBoundaryPoints(Range.START_TO_START, b.range))
        .map(({ target }) => target);

type Resolved = { target: Target; approximate: boolean } | undefined;

/**
 * Kept while the page lives, so quote searches are cached across passes. A pass stops searching
 * at `deadline`: markers it didn't reach keep their last targets and make the pass `unfinished`.
 */
export const createMarkerResolver = () => {
  let matcher = createQuoteMatcher();
  let previous = new Map<string, ResolvedMarker>();

  const resolveAll = (
    anchors: readonly { id: string; anchor: MarkerAnchor }[],
    deadline: number,
  ) => {
    if (anchors.length === 0) {
      matcher = createQuoteMatcher();
      previous = new Map();
      return { markers: [], unfinished: false };
    }
    let index: TextIndex | undefined;
    const textIndex = () => (index ??= indexText());
    let matchQuote: ReturnType<typeof matcher> | undefined;

    const resolveTarget = (anchor: MarkerTarget): Resolved | typeof deferred => {
      const element = anchor.kind === "element" ? bySelector(anchor.selector) : undefined;
      const { quote } = anchor;
      if (element && (!quote || isBlank(quote.exact) || startsWithQuote(element, quote.exact))) {
        return { target: element, approximate: false };
      }
      if (!quote) return undefined;
      matchQuote ??= matcher(textIndex().text);
      const match = matchQuote(quote, anchor.position?.start, deadline);
      if (match === deferred) return deferred;
      const range = match && rangeBetween(textIndex(), match.start, match.end);
      if (match && range) {
        const target = anchor.kind === "element" ? (elementAround(range) ?? range) : range;
        return { target, approximate: match.approximate };
      }
      return element && { target: element, approximate: true };
    };

    const safely = (anchor: MarkerTarget) => {
      try {
        return resolveTarget(anchor);
      } catch {
        return undefined;
      }
    };

    const resolve = (id: string, anchor: MarkerAnchor): ResolvedMarker | typeof deferred => {
      if (anchor.kind !== "group") {
        const resolved = safely(anchor);
        if (resolved === deferred) return deferred;
        return {
          id,
          targets: resolved ? [resolved.target] : [],
          approximate: resolved?.approximate ?? false,
        };
      }
      const parts = anchor.parts.map(safely);
      if (parts.includes(deferred)) return deferred;
      const found = parts.filter((part): part is NonNullable<Resolved> => part !== undefined);
      const targets = inDocumentOrder(found.map(({ target }) => target));
      return {
        id,
        targets,
        approximate: found.length < parts.length || found.some(({ approximate }) => approximate),
        found: found.length,
      };
    };

    let unfinished = false;
    const markers = anchors.map(({ id, anchor }): ResolvedMarker => {
      const resolved = resolve(id, anchor);
      if (resolved !== deferred) return resolved;
      unfinished = true;
      const kept = previous.get(id);
      return kept && kept.targets.length > 0 && kept.targets.every(isConnected)
        ? kept
        : { id, targets: [], approximate: false };
    });
    previous = new Map(markers.map((marker) => [marker.id, marker]));
    return { markers, unfinished };
  };

  return resolveAll;
};
