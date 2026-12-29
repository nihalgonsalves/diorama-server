import { ChevronLeft, ChevronRight } from "lucide-react";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";

import type { ListPage } from "./list-page.ts";

const styles = {
  pager: flex({ align: "center", justify: "space-between", gap: "3", marginTop: "4" }),
  step: cx(
    button(),
    css({ "&[aria-disabled=true]": { color: "text-disabled", cursor: "not-allowed" } }),
  ),
  range: css({ color: "text-secondary", fontSize: "text-sm", lineHeight: "text-sm" }),
};

export const Pager = ({
  page: { start, end, total, previous, next },
  loading,
  onMove,
}: {
  page: ListPage;
  loading: boolean;
  onMove: (start: number) => void;
}) => (
  <nav aria-label="Pages" className={styles.pager}>
    <button
      type="button"
      className={styles.step}
      aria-disabled={previous === undefined}
      onClick={() => {
        if (previous !== undefined && !loading) onMove(previous);
      }}
    >
      <ChevronLeft className={iconStyle} />
      Previous
    </button>
    <span aria-live="polite" className={styles.range}>
      {end - start > 1 ? `${start + 1}–${end}` : end}
      {total !== undefined && ` of ${total}`}
    </span>
    <button
      type="button"
      className={styles.step}
      aria-disabled={next === undefined}
      aria-busy={loading}
      onClick={() => {
        if (next !== undefined && !loading) onMove(next);
      }}
    >
      Next
      <ChevronRight className={iconStyle} />
    </button>
  </nav>
);
