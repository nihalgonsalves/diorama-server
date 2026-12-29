import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { surfaceStyle } from "./popover.ts";

const placement = {
  position: "fixed",
  // Near the top rather than centred: inline views may be short.
  top: "8",
  insetInline: "4",
  maxHeight: "[calc(100dvh - 2 * token(spacing.8))]",
  overflowY: "auto",
  marginInline: "auto",
  padding: "4",
  outline: "none",
} as const;

export const dialogStyles = {
  backdrop: css({
    position: "fixed",
    inset: "0",
    background: "overlay",
  }),
  dialog: cx(surfaceStyle, css(placement, { maxWidth: "[24rem]" })),
  wideDialog: cx(
    surfaceStyle,
    css(placement, {
      display: "flex",
      flexDirection: "column",
      gap: "4",
      maxWidth: "[32rem]",
      padding: "6",
      _narrow: {
        top: "4",
        insetInline: "2",
        maxHeight: "[calc(100dvh - 2 * token(spacing.4))]",
        padding: "4",
      },
    }),
  ),
  title: css({
    marginTop: "0",
    marginBottom: "2",
    fontSize: "heading-xs",
    lineHeight: "heading-xs",
    fontWeight: "semibold",
    overflowWrap: "anywhere",
  }),
  description: css({ color: "text-secondary" }),
  actions: hstack({ gap: "2", justify: "flex-end", marginTop: "4" }),
};
