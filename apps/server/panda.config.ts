import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { defineConfig, defineRecipe } from "@pandacss/dev";

import { focusRing } from "./src/shared/focus-ring.ts";
import { stableScrollbar } from "./src/shared/scrollbar.ts";

const designTokenFiles = ["theme.css", "tokens.css"].map((file) =>
  fileURLToPath(import.meta.resolve(`@diorama-server/design-tokens/${file}`)),
);
const designTokenNames = designTokenFiles.flatMap((file) =>
  [...readFileSync(file, "utf8").matchAll(/^\s*--([\w-]+):/gm)].map(([, name = ""]) => name),
);

const aliasesOf = (pattern: RegExp) =>
  Object.fromEntries(
    designTokenNames.flatMap((name) => {
      const [, key] = pattern.exec(name) ?? [];
      // `--space-0-5` is Panda's `0.5`.
      return key === undefined
        ? []
        : [[key.replace(/^(\d+)-(\d+)$/, "$1.$2"), { value: `var(--${name})` }]];
    }),
  );

// Aliases of the design tokens' variables, not values of their own: MCP Apps hosts replace those
// variables in views.
const spacing = {
  0: { value: "0" },
  ...aliasesOf(/^space-(.+)$/),
  ...aliasesOf(/^(safe-inset-.+)$/),
};
const tokens = {
  colors: aliasesOf(/^color-(.+)$/),
  fonts: aliasesOf(/^font-(sans|mono)$/),
  fontWeights: aliasesOf(/^font-weight-(.+)$/),
  fontSizes: aliasesOf(/^font-(.+)-size$/),
  lineHeights: aliasesOf(/^font-(.+)-line-height$/),
  radii: aliasesOf(/^border-radius-(.+)$/),
  borderWidths: aliasesOf(/^border-width-(.+)$/),
  shadows: aliasesOf(/^shadow-(.+)$/),
  spacing,
  sizes: { ...spacing, full: { value: "100%" } },
};

const brandFill = {
  borderColor: "background-brand",
  background: "background-brand",
  color: "text-on-brand",
  _hover: {
    background:
      "[color-mix(in oklch, var(--color-background-brand), var(--color-text-on-brand) 12%)]",
  },
} as const;

const button = defineRecipe({
  className: "button",
  // Panda sees only literal variants, not the ones that components pass on.
  staticCss: [{ size: ["*"], variant: ["*"] }],
  base: {
    display: "inline-flex",
    gap: "2",
    alignItems: "center",
    paddingBlock: "1",
    paddingInline: "3",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-primary",
    borderRadius: "md",
    background: "background-ghost",
    color: "text-primary",
    font: "inherit",
    fontWeight: "medium",
    textDecoration: "none",
    whiteSpace: "nowrap",
    cursor: "pointer",
    _hover: { background: "background-secondary" },
    _focusVisible: focusRing,
    _disabled: { cursor: "not-allowed" },
    _pressed: {
      ...brandFill,
      // Forced colours replace backgrounds, which would hide the state.
      _highContrast: {
        forcedColorAdjust: "none",
        borderColor: "[Highlight]",
        background: "[Highlight]",
        color: "[HighlightText]",
      },
    },
  },
  variants: {
    size: {
      large: { paddingBlock: "2", paddingInline: "6", fontSize: "text-lg", lineHeight: "text-lg" },
      icon: {
        justifyContent: "center",
        minWidth: "8",
        height: "8",
        paddingBlock: "0",
        paddingInline: "2",
      },
      smallIcon: {
        justifyContent: "center",
        minWidth: "6",
        height: "6",
        paddingBlock: "0",
        paddingInline: "1",
      },
    },
    variant: {
      primary: brandFill,
      link: {
        paddingBlock: "0",
        paddingInline: "0",
        borderStyle: "none",
        color: "text-secondary",
        fontSize: "text-xs",
        fontWeight: "normal",
        _hover: { background: "background-ghost", textDecoration: "underline" },
      },
      ghost: {
        borderStyle: "none",
        color: "text-secondary",
        _hover: { color: "text-primary" },
      },
      danger: {
        borderColor: "border-danger",
        background: "background-danger",
        color: "text-danger",
        _hover: {
          background:
            "[color-mix(in oklch, var(--color-background-danger), var(--color-text-danger) 12%)]",
        },
      },
    },
  },
});

const buttonGroup = defineRecipe({
  className: "button-group",
  base: {
    display: "flex",
    width: "fit-content",
    "& > *:focus-visible": { position: "relative", zIndex: "1" },
    "& > *:not(:first-child)": {
      borderInlineStartWidth: "[0]",
      borderStartStartRadius: "[0]",
      borderEndStartRadius: "[0]",
    },
    "& > *:not(:last-child)": { borderStartEndRadius: "[0]", borderEndEndRadius: "[0]" },
    "& > [data-narrow-hidden]": { _narrow: { display: "none" } },
    "& > *:has(+ [data-narrow-hidden]:last-child)": {
      _narrow: { borderStartEndRadius: "md", borderEndEndRadius: "md" },
    },
  },
});

export default defineConfig({
  presets: ["@pandacss/preset-base"],
  include: ["./src/**/*.{ts,tsx}"],
  exclude: ["./src/**/*.test.ts", "./src/browser/view/**"],
  outdir: "styled-system",
  dependencies: designTokenFiles,
  importMap: "#styled-system",
  preflight: false,
  strictTokens: true,
  optimize: { removeUnusedTokens: true },
  globalCss: {
    // Components set their own `display`, which would otherwise show hidden elements.
    "[hidden]": { display: "none !important" },
    ":root:has([data-app-page])": { ...stableScrollbar, scrollPaddingTop: "[3.5rem]" },
    ":root:has(#nd-docs-layout)": stableScrollbar, // typos:disable-line
    // Keeps the sticky top bar beneath dialogs, which render outside the page.
    "[data-app-page]": { isolation: "isolate" },
    body: {
      color: "text-primary",
      fontFamily: "sans",
      fontSize: "text-sm",
      lineHeight: "text-sm",
    },
    // On the body, because dialogs render outside the page's element.
    "body:has([data-home-page])": {
      fontFamily: "['Bricolage Grotesque Variable', {fonts.sans}]",
    },
  },
  conditions: {
    extend: {
      // A view is its own document, so the viewport is the view's.
      narrow: "@media (width < 48rem)",
    },
  },
  theme: {
    keyframes: {
      appear: { from: { opacity: "0" } },
      standUp: { from: { transform: "scaleY(0)" } },
      rise: { from: { opacity: "0", transform: "translateY(0.4em)" } },
      vanish: { to: { opacity: "0", visibility: "hidden" } },
      pulse: { to: { opacity: "0.4" } },
      spin: { to: { rotate: "360deg" } },
    },
    tokens,
    recipes: { button, buttonGroup },
  },
});
