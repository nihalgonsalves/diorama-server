import { css } from "#styled-system/css";

export const skeletonStyle = css({
  display: "block",
  width: "full",
  height: "full",
  background: "background-tertiary",
  animation: "[pulse 1.2s ease-in-out infinite alternate]",
  _motionReduce: { animation: "none" },
});
