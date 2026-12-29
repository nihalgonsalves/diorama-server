import {
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";

export const fixedHeight = "[data-fixed-height] &";

export const isFixedHeight = (dimensions: McpUiHostContext["containerDimensions"]) =>
  dimensions !== undefined && "height" in dimensions;

let appliedVariables: string[] = [];

const applySafeArea = (insets: McpUiHostContext["safeAreaInsets"]) => {
  for (const side of ["top", "right", "bottom", "left"] as const) {
    document.documentElement.style.setProperty(`--safe-area-${side}`, `${insets?.[side] ?? 0}px`);
  }
};

/** A host's variables can refer to others that only its views have, so pages get computed values. */
export const computedHostVariables = () => {
  const computed = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    appliedVariables
      .map((name) => [name, computed.getPropertyValue(name).trim()] as const)
      .filter(([, value]) => value !== ""),
  );
};

/** Takes the host's whole current context: variables it no longer sends fall back to ours. */
export const applyHostContextToDocument = (context: McpUiHostContext | undefined) => {
  const root = document.documentElement;
  if (context?.theme) applyDocumentTheme(context.theme);
  applySafeArea(context?.safeAreaInsets);
  for (const name of appliedVariables) root.style.removeProperty(name);
  const variables = context?.styles?.variables;
  if (variables) applyHostStyleVariables(variables);
  appliedVariables = Object.entries(variables ?? {})
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name);
  root.toggleAttribute("data-host-styles", appliedVariables.length > 0);
  if (context?.styles?.css?.fonts !== undefined) applyHostFonts(context.styles.css.fonts);
  root.toggleAttribute("data-fixed-height", isFixedHeight(context?.containerDimensions));
};
