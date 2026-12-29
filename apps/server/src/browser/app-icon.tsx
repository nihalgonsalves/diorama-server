import { css, cx } from "#styled-system/css";

import cube from "../assets/cube.svg?inline";
import { iconStyle } from "../shared/icon.ts";

const style = cx(iconStyle, css({ flexShrink: "0", marginTop: "0.5" }));

export const AppIcon = ({ className }: { className?: string }) => (
  <img className={cx(style, className)} src={cube} alt="" />
);
