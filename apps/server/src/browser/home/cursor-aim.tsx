import { css } from "#styled-system/css";

import type { Target } from "./demo-state.ts";

const styles = {
  row: css({ position: "absolute", left: "[62%]", top: "[50%]" }),
  corner: css({ position: "absolute", left: "[78%]", top: "[70%]" }),
};

/** A point, because the bounds of a turned element are much larger than it looks. */
export const CursorAim = ({ target, at }: { target: Target; at: keyof typeof styles }) => (
  <span className={styles[at]} data-demo-target={target} aria-hidden="true" />
);
