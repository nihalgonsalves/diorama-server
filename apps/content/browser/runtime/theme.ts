import type { Theme } from "@diorama-server/protocol/runtime";

const mentionsSystemScheme = (text: string) => text.includes("prefers-color-scheme");

/** Sheets from other origins can't be read: they might follow the system, so they count. */
const sheetFollowsSystem = (sheet: CSSStyleSheet) => {
  const pending: (CSSStyleSheet | CSSRule)[] = [sheet];
  for (const item of pending) {
    if (item instanceof CSSStyleSheet) {
      if (mentionsSystemScheme(item.media.mediaText)) return true;
      try {
        pending.push(...item.cssRules);
      } catch {
        return true;
      }
    } else if (item instanceof CSSImportRule) {
      if (mentionsSystemScheme(item.media.mediaText)) return true;
      if (item.styleSheet) pending.push(item.styleSheet);
    } else if (item instanceof CSSGroupingRule) {
      if (item instanceof CSSConditionRule && mentionsSystemScheme(item.conditionText)) return true;
      pending.push(...item.cssRules);
    }
  }
  return false;
};

/**
 * In a view, `prefers-color-scheme` follows the system in most browsers, not the chat. Pages that
 * declare both schemes take the chat's instead, so `light-dark()` and system colours match it.
 * Pages that style themselves with that media query keep following the system, so their colours
 * and canvas agree, and so do pages that set a scheme themselves, such as with a theme switch.
 */
export const followHostTheme = () => {
  const root = document.documentElement;
  let theme: Theme | undefined;
  /** What was written, so a scheme the page sets inline itself is never replaced or removed. */
  let written: Theme | undefined;

  const pageTakesHostTheme = () => {
    const declared = new Set(getComputedStyle(root).colorScheme.split(" "));
    return (
      declared.has("light") &&
      declared.has("dark") &&
      ![...document.styleSheets].some((sheet) => sheetFollowsSystem(sheet))
    );
  };

  const apply = () => {
    if (document.readyState === "loading") return;
    if (written !== undefined) {
      if (root.style.colorScheme !== written) {
        written = undefined;
        return;
      }
      root.style.removeProperty("color-scheme");
      written = undefined;
    }
    if (theme !== undefined && root.style.colorScheme === "" && pageTakesHostTheme()) {
      root.style.colorScheme = theme;
      written = theme;
    }
  };

  // The page may switch its scheme with a class, attribute or style on the root. Pages may also
  // animate the root's style every frame: only a change to its scheme is worth a style recalc.
  const observer = new MutationObserver((records) => {
    const schemeMayHaveChanged = records.some(
      ({ attributeName }) =>
        attributeName !== "style" || root.style.colorScheme !== (written ?? ""),
    );
    if (!schemeMayHaveChanged) return;
    apply();
    observer.takeRecords();
  });
  const applyUnobserved = () => {
    apply();
    observer.takeRecords();
  };
  observer.observe(root, { attributes: true });

  addEventListener("DOMContentLoaded", applyUnobserved, { once: true });
  // Stylesheets that hadn't loaded by then may declare schemes or follow the system.
  addEventListener("load", applyUnobserved, { once: true });

  return (next: Theme | undefined) => {
    if (next === undefined || next === theme) return;
    theme = next;
    applyUnobserved();
  };
};
