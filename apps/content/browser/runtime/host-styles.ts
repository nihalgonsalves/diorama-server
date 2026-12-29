import {
  type PageStyles,
  pageStyleLayerOrder,
  pageStyleLayers,
} from "@diorama-server/protocol/runtime";

/**
 * The host's variables go in a cascade layer above the theme's and below every style of the
 * page's own, so they only fill in variables the page doesn't set itself. They are set through the
 * CSSOM rather than as text, so a value can't end the rule.
 *
 * Where a host sends styles, our brand colour gives way to the host's, as in the app.
 */
const brandGivesWay: [string, string][] = [
  ["--color-background-brand", "var(--color-background-inverse)"],
  ["--color-text-on-brand", "var(--color-text-inverse)"],
];

export const followHostStyles = () => {
  let fonts: HTMLStyleElement | undefined;
  let variablesRule: CSSStyleRule | undefined;

  const variables = () => {
    if (variablesRule) return variablesRule;
    const element = document.createElement("style");
    element.textContent = `${pageStyleLayerOrder} @layer ${pageStyleLayers.host} { :where(:root) {} }`;
    document.head.prepend(element);
    const layer = [...(element.sheet?.cssRules ?? [])].find(
      (candidate) => candidate instanceof CSSLayerBlockRule,
    );
    const rule = layer instanceof CSSLayerBlockRule ? layer.cssRules[0] : undefined;
    if (!(rule instanceof CSSStyleRule)) throw new Error("The host styles rule wasn't parsed");
    variablesRule = rule;
    return rule;
  };

  return (styles: PageStyles | undefined) => {
    const hostEntries = Object.entries(styles?.variables ?? {});
    if (hostEntries.length > 0 || variablesRule) {
      const rule = variables();
      rule.style.cssText = "";
      const entries = hostEntries.length > 0 ? [...brandGivesWay, ...hostEntries] : [];
      for (const [name, value] of entries) rule.style.setProperty(name, value);
    }

    const fontCss = styles?.css?.fonts ?? "";
    if (fontCss !== "" || fonts) {
      if (!fonts) {
        fonts = document.createElement("style");
        document.head.prepend(fonts);
      }
      if (fonts.textContent !== fontCss) fonts.textContent = fontCss;
    }
  };
};
