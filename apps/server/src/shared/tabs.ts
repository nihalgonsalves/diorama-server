import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { focusRing } from "./focus-ring.ts";

export const tabStyles = {
  tabs: flex({
    gap: "6",
    padding: "0",
    marginTop: "0",
    marginBottom: "4",
    listStyle: "none",
    borderBottomWidth: "regular",
    borderBottomStyle: "solid",
    borderBottomColor: "border-secondary",
    _narrow: { columnGap: "3", rowGap: "0", flexWrap: "wrap", marginBottom: "3" },
  }),
  item: css({
    flexShrink: "0",
    maxWidth: "full",
    "&:last-child": { flexShrink: "1", minWidth: "0" },
  }),
  tab: css({
    display: "block",
    position: "relative",
    maxWidth: "full",
    paddingBlock: "2",
    paddingInline: "0",
    borderStyle: "none",
    borderRadius: "sm",
    background: "background-ghost",
    color: "text-secondary",
    font: "inherit",
    fontSize: "text-md",
    lineHeight: "text-md",
    fontWeight: "medium",
    textDecoration: "none",
    cursor: "pointer",
    _hover: { color: "text-primary" },
    _focusVisible: focusRing,
    _narrow: { paddingBlock: "3", fontSize: "text-sm", lineHeight: "text-sm" },
    "&:is([aria-current], [aria-selected=true])": {
      color: "text-primary",
      _after: {
        content: "''",
        position: "absolute",
        insetInline: "0",
        bottom: "0",
        borderBottomWidth: "thick",
        borderBottomStyle: "solid",
        borderBottomColor: "border-current",
      },
    },
  }),
};
