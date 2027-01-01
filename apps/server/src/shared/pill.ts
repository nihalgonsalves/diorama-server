import { css } from "#styled-system/css";

export const pillStyles = css.raw({
  flexShrink: "0",
  paddingInline: "2",
  borderWidth: "regular",
  borderStyle: "solid",
  borderColor: "border-primary",
  borderRadius: "full",
  color: "text-secondary",
  fontSize: "text-xs",
  lineHeight: "text-xs",
});

export const pillStyle = css(pillStyles);
