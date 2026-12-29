import { css } from "#styled-system/css";

export const fadeInStyle = css({
  animation: "[appear 0.15s 0.05s ease-out backwards]",
  _motionReduce: { animation: "none" },
});
