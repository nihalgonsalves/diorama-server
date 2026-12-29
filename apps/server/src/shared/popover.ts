import { css } from "#styled-system/css";

const surface = {
  borderWidth: "regular",
  borderStyle: "solid",
  borderColor: "border-primary",
  borderRadius: "xl",
  background: "background-primary",
  color: "text-primary",
  boxShadow: "lg",
  fontFamily: "sans",
  fontSize: "text-sm",
  lineHeight: "text-sm",
} as const;

export const surfaceStyle = css(surface);

export const popoverStyle = css({
  ...surface,
  positionTryFallbacks:
    "flip-block, flip-inline, flip-block flip-inline, bottom span-all, top span-all",
  margin: "2",
  "&:not(:popover-open)": { display: "none" },
});
