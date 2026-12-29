import type { MarkerTarget } from "@diorama-server/protocol/runtime";
import search from "approx-string-match";

type Quote = NonNullable<MarkerTarget["quote"]>;
type QuoteMatch = { start: number; end: number; approximate: boolean };
type Scope = "near" | "everywhere";

const maxOccurrences = 1_000;
const fuzzyWindow = 2_000;
const maxWholeTextFuzzySearch = 500_000;
const minSimilarity = 0.75;
const minQuoteLengthWithoutContext = 16;
/** A whole-text search that found nothing isn't repeated until the text's length changes this much. */
const textChangeToSearchAgain = 0.1;

export const normalizeSpaces = (text: string) => text.replaceAll(/\s+/g, " ");

export const isBlank = (text: string) => text.trim() === "";

const distanceScore = (start: number, expectedStart: number, textLength: number) =>
  Math.abs(start - expectedStart) / Math.max(textLength, 1);

const findExact = (text: string, quote: Quote, expectedStart: number) => {
  let best: { start: number; score: number } | undefined;
  let found = 0;
  for (
    let start = text.indexOf(quote.exact);
    start !== -1 && found < maxOccurrences;
    start = text.indexOf(quote.exact, start + 1)
  ) {
    found += 1;
    const end = start + quote.exact.length;
    const score =
      (text.endsWith(quote.prefix, start) ? 2 : 0) +
      (text.startsWith(quote.suffix, end) ? 2 : 0) -
      distanceScore(start, expectedStart, text.length);
    if (!best || score > best.score) best = { start, score };
  }
  return best && { start: best.start, end: best.start + quote.exact.length };
};

const collapseWhitespace = (text: string) => {
  const offsets = new Uint32Array(text.length + 1);
  let collapsed = "";
  let length = 0;
  let copied = 0;
  const copyUntil = (end: number) => {
    collapsed += text.slice(copied, end);
    for (let index = copied; index < end; index += 1) offsets[length++] = index;
  };
  for (const run of text.matchAll(/\s+/g)) {
    copyUntil(run.index);
    collapsed += " ";
    offsets[length++] = run.index;
    copied = run.index + run[0].length;
  }
  copyUntil(text.length);
  offsets[length] = text.length;
  return { text: collapsed, offsets: offsets.subarray(0, length + 1) };
};

const collapsedOffset = (offsets: Uint32Array, raw: number) => {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((offsets[middle] ?? 0) <= raw) low = middle;
    else high = middle - 1;
  }
  return low;
};

const maxErrorsFor = (pattern: string) => Math.floor(pattern.length * (1 - minSimilarity));

const similarity = (pattern: string, text: string) => {
  if (pattern === "") return undefined;
  const errors = search(text, pattern, maxErrorsFor(pattern))[0]?.errors;
  return errors === undefined ? 0 : 1 - errors / pattern.length;
};

const searchIn = (text: string, pattern: string, expectedStart: number, scope: Scope) => {
  if (scope === "everywhere") return search(text, pattern, maxErrorsFor(pattern));
  const windowStart = Math.max(0, expectedStart - pattern.length - fuzzyWindow);
  const windowEnd = expectedStart + 2 * pattern.length + fuzzyWindow;
  const matches = search(text.slice(windowStart, windowEnd), pattern, maxErrorsFor(pattern));
  for (const match of matches) {
    match.start += windowStart;
    match.end += windowStart;
  }
  return matches;
};

/**
 * `search` reports only the matches with the fewest errors, which may be a similar passage
 * elsewhere: searching with the context too finds the passage that kept its surroundings.
 */
const withinContext = (text: string, quote: Quote, expectedStart: number, scope: Scope) => {
  if (quote.prefix === "" && quote.suffix === "") return [];
  const passages = searchIn(
    text,
    quote.prefix + quote.exact + quote.suffix,
    Math.max(0, expectedStart - quote.prefix.length),
    scope,
  );
  return passages.slice(0, maxOccurrences).flatMap((passage) => {
    const inner = search(
      text.slice(passage.start, passage.end),
      quote.exact,
      maxErrorsFor(quote.exact),
    );
    const offFromPrefix = (match: { start: number }) => Math.abs(match.start - quote.prefix.length);
    const closest = inner.reduce<(typeof inner)[number] | undefined>(
      (best, match) => (!best || offFromPrefix(match) < offFromPrefix(best) ? match : best),
      undefined,
    );
    return closest
      ? [{ ...closest, start: closest.start + passage.start, end: closest.end + passage.start }]
      : [];
  });
};

const findApproximate = (text: string, quote: Quote, expectedStart: number, scope: Scope) => {
  const candidates = [
    ...searchIn(text, quote.exact, expectedStart, scope),
    ...withinContext(text, quote, expectedStart, scope),
  ];

  let best: { start: number; end: number; score: number } | undefined;
  for (const candidate of candidates.slice(0, 2 * maxOccurrences)) {
    const prefix = similarity(
      quote.prefix,
      text.slice(Math.max(0, candidate.start - quote.prefix.length), candidate.start),
    );
    const suffix = similarity(
      quote.suffix,
      text.slice(candidate.end, candidate.end + quote.suffix.length),
    );
    if (
      quote.exact.length < minQuoteLengthWithoutContext &&
      !((prefix ?? 0) >= minSimilarity || (suffix ?? 0) >= minSimilarity)
    ) {
      continue;
    }
    const score =
      50 * (1 - candidate.errors / quote.exact.length) +
      20 * (prefix ?? 0) +
      20 * (suffix ?? 0) -
      2 * distanceScore(candidate.start, expectedStart, text.length);
    if (!best || score > best.score) best = { start: candidate.start, end: candidate.end, score };
  }
  return best;
};

export const deferred = Symbol("deferred");

/**
 * Kept while the page lives. `matcher(text)` matches quotes against one version of the page's
 * text, caching every result until the text changes. Once `deadline` (a `performance.now()` time)
 * has passed, quotes without a cached result return `deferred`: call `matcher(text)` once a pass.
 */
export const createQuoteMatcher = () => {
  let current: { text: string; results: Map<string, QuoteMatch | undefined> } | undefined;
  // Page text length when a whole-text search for each key last found nothing.
  const missedEverywhere = new Map<string, number>();

  return (text: string) => {
    if (current?.text !== text) current = { text, results: new Map() };
    const { results } = current;
    let collapsed: ReturnType<typeof collapseWhitespace> | undefined;
    let searched = false;

    const inCollapsed = (
      quote: Quote,
      expectedStart: number,
      find: (
        text: string,
        quote: Quote,
        expectedStart: number,
      ) => { start: number; end: number } | undefined,
    ) => {
      collapsed ??= collapseWhitespace(text);
      const { offsets } = collapsed;
      const found = find(
        collapsed.text,
        {
          exact: normalizeSpaces(quote.exact),
          prefix: normalizeSpaces(quote.prefix),
          suffix: normalizeSpaces(quote.suffix),
        },
        collapsedOffset(offsets, expectedStart),
      );
      return (
        found && {
          start: offsets[found.start] ?? text.length,
          end: offsets[found.end] ?? text.length,
        }
      );
    };

    const searchedEverywhereRecently = (key: string) => {
      const length = missedEverywhere.get(key);
      return (
        length !== undefined &&
        Math.abs(text.length - length) <= textChangeToSearchAgain * Math.max(length, 1)
      );
    };

    const find = (
      quote: Quote,
      expectedStart: number,
      key: string,
      deadline: number,
    ): QuoteMatch | undefined | typeof deferred => {
      const exact =
        findExact(text, quote, expectedStart) ?? inCollapsed(quote, expectedStart, findExact);
      if (exact) return { ...exact, approximate: false };
      const near = inCollapsed(quote, expectedStart, (collapsedText, collapsedQuote, start) =>
        findApproximate(collapsedText, collapsedQuote, start, "near"),
      );
      if (near) return { ...near, approximate: true };
      if (text.length > maxWholeTextFuzzySearch || searchedEverywhereRecently(key))
        return undefined;
      if (performance.now() > deadline) return deferred;
      const anywhere = inCollapsed(quote, expectedStart, (collapsedText, collapsedQuote, start) =>
        findApproximate(collapsedText, collapsedQuote, start, "everywhere"),
      );
      if (!anywhere) missedEverywhere.set(key, text.length);
      return anywhere && { ...anywhere, approximate: true };
    };

    return (
      quote: Quote,
      expectedStart = 0,
      deadline = Infinity,
    ): QuoteMatch | undefined | typeof deferred => {
      if (isBlank(quote.exact)) return undefined;
      const key = `${expectedStart}\0${quote.exact}\0${quote.prefix}\0${quote.suffix}`;
      if (results.has(key)) return results.get(key);
      // The first search always runs to the end, so a pass that starts late still makes progress.
      const first = !searched;
      if (!first && performance.now() > deadline) return deferred;
      searched = true;
      const result = find(quote, expectedStart, key, first ? Infinity : deadline);
      if (result !== deferred) results.set(key, result);
      return result;
    };
  };
};
