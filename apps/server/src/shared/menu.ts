import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { surfaceStyle } from "./popover.ts";
import { thinScrollbar } from "./scrollbar.ts";

const highlightOutline = {
  outlineWidth: "thick",
  outlineStyle: "solid",
  outlineColor: "ring-primary",
  outlineOffset: "[calc(var(--border-width-thick) * -1)]",
} as const;

const itemLayout = {
  paddingBlock: "2",
  paddingInline: "3",
  borderRadius: "lg",
  cursor: "pointer",
  userSelect: "none",
  outline: "none",
  "&[data-highlighted]": {
    background: "background-secondary",
    _moreContrast: highlightOutline,
    _highContrast: highlightOutline,
  },
} as const;

export const menuStyles = {
  /** With a ghost `button`: open, it's marked pressed, which would otherwise fill it with the brand colour. */
  trigger: css({
    _pressed: {
      background: "background-secondary",
      color: "text-primary",
      _hover: { background: "background-secondary" },
    },
  }),
  popup: cx(
    surfaceStyle,
    css({
      minWidth: "[13rem]",
      maxHeight: "[var(--menu-max-height, var(--available-height))]",
      overflowY: "auto",
      ...thinScrollbar,
      padding: "2",
      outline: "none",
    }),
  ),
  separator: css({
    marginBlock: "2",
    marginInline: "3",
    borderTopWidth: "regular",
    borderTopStyle: "solid",
    borderTopColor: "border-secondary",
  }),
  item: hstack({
    ...itemLayout,
    gap: "3",
    "&[data-disabled]": { color: "text-disabled", cursor: "default" },
  }),
  radioItem: css({
    display: "grid",
    gridTemplateColumns: "[auto 1fr auto]",
    alignItems: "center",
    columnGap: "3",
    ...itemLayout,
  }),
  check: css({
    display: "flex",
    visibility: "hidden",
    "&[data-checked]": { visibility: "visible" },
  }),
  linkItem: css({ color: "[inherit]", textDecoration: "none" }),
  submenuArrow: css({ marginInlineStart: "[auto]" }),
  detail: css({
    paddingInlineStart: "3",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
};
