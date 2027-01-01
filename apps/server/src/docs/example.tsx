import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";

import { surfaceStyle } from "../shared/popover.ts";

const styles = {
  figure: cx(
    "not-prose",
    css({
      marginBlock: "6",
      padding: "6",
      borderRadius: "xl",
      background: "background-secondary",
      _narrow: { padding: "3" },
    }),
  ),
  surface: cx(
    surfaceStyle,
    css({
      display: "flex",
      flexDirection: "column",
      gap: "4",
      maxWidth: "[32rem]",
      marginInline: "auto",
      padding: "6",
      _narrow: { padding: "4" },
    }),
  ),
  caption: css({
    marginTop: "3",
    color: "text-secondary",
    fontSize: "text-sm",
    lineHeight: "text-sm",
    textAlign: "center",
  }),
};

export const Example = ({ caption, children }: { caption: string; children: ReactNode }) => (
  <figure className={styles.figure}>
    <div className={styles.surface} inert>
      {children}
    </div>
    <figcaption className={styles.caption}>Example: {caption}</figcaption>
  </figure>
);
