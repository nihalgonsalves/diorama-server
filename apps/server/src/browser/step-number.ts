import { cva } from "#styled-system/css";

export const stepNumberStyle = cva({
  base: {
    display: "grid",
    placeItems: "center",
    flexShrink: "0",
    width: "6",
    height: "6",
    borderRadius: "full",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    fontWeight: "medium",
  },
  variants: {
    look: {
      plain: { background: "background-tertiary" },
      current: { background: "background-brand", color: "text-on-brand" },
    },
  },
  defaultVariants: { look: "plain" },
});
