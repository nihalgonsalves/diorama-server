import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { popoverStyle } from "../../shared/popover.ts";

export const numberBadge = {
  display: "grid",
  placeItems: "center",
  width: "6",
  height: "6",
  borderRadius: "full",
  background: "background-comment",
  color: "text-on-comment",
  fontSize: "text-xs",
  fontWeight: "semibold",
} as const;

export const sharedStyles = {
  popover: cx(
    popoverStyle,
    css({
      width: "[min(21.25rem, calc(100vw - var(--space-6)))]",
      maxHeight: "[min(30rem, calc(100vh - var(--space-6)))]",
      padding: "3",
      overflow: "auto",
    }),
  ),
  aboveListButton: css({
    positionAnchor: "--comments-list-button",
    positionArea: "top span-left",
  }),
  popoverHeading: css({
    truncate: true,
    marginTop: "0",
    marginBottom: "2",
    color: "text-secondary",
    fontSize: "text-xs",
    fontWeight: "medium",
  }),
  actions: hstack({ gap: "2", justify: "flex-end", marginTop: "2" }),
  list: css({ padding: "0", listStyle: "none" }),
};
