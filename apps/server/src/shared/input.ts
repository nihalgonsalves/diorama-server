import { css } from "#styled-system/css";

import { focusRing } from "./focus-ring.ts";

export const inputStyle = css({
  width: "full",
  paddingBlock: "1",
  paddingInline: "3",
  borderWidth: "regular",
  borderStyle: "solid",
  borderColor: "border-primary",
  borderRadius: "md",
  background: "background-ghost",
  color: "inherit",
  font: "inherit",
  _focusVisible: focusRing,
});
