import type { ReactNode } from "react";

import { css } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

const styles = {
  bar: css({
    flexShrink: "0",
    borderBottomWidth: "regular",
    borderBottomStyle: "solid",
    borderBottomColor: "border-bar",
    background: "background-bar",
  }),
  row: css({
    display: "grid",
    gridTemplateColumns: "[minmax(0, 1fr) auto minmax(0, 1fr)]",
    alignItems: "center",
    gap: "3",
    // Fits a `button({ size: "icon" })`, so the bar keeps its height while its slots fill.
    gridAutoRows: "[token(sizes.8)]",
    paddingBlock: "3",
    paddingInline: "6",
    _narrow: { gridTemplateColumns: "[minmax(0, 1fr) auto auto]", paddingInline: "3" },
  }),
  start: css({ display: "flex", minWidth: "0" }),
  end: hstack({ gap: "3", justifySelf: "end" }),
};

export const TopBar = ({
  start,
  center,
  end,
}: {
  start: ReactNode;
  center?: ReactNode;
  end?: ReactNode;
}) => (
  <header className={styles.bar}>
    <div className={styles.row}>
      <div className={styles.start}>{start}</div>
      <div>{center}</div>
      <div className={styles.end}>{end}</div>
    </div>
  </header>
);
