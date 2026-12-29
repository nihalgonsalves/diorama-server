import { css, cva } from "#styled-system/css";

export const hintStyle = css({
  display: "block",
  color: "text-secondary",
  fontSize: "text-xs",
  lineHeight: "text-xs",
});

export const touchTarget = cva({
  base: {
    position: "relative",
    _narrow: { _after: { content: "''", position: "absolute" } },
  },
  variants: {
    reach: {
      small: { _narrow: { paddingBlock: "2", _after: { inset: "-1" } } },
      medium: { _narrow: { _after: { inset: "-2" } } },
      large: { _narrow: { _after: { inset: "-3" } } },
    },
  },
  defaultVariants: { reach: "small" },
});
