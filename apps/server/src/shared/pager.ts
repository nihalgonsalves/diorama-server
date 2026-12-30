import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

export const pagerStyles = {
  pager: flex({ align: "center", justify: "space-between", gap: "3", marginTop: "4" }),
  step: cx(
    button(),
    css({ "&[aria-disabled=true]": { color: "text-disabled", cursor: "not-allowed" } }),
  ),
  range: css({ color: "text-secondary", fontSize: "text-sm", lineHeight: "text-sm" }),
};
