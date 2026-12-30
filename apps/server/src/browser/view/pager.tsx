import { ChevronLeft, ChevronRight } from "lucide-react";

import { iconStyle } from "../../shared/icon.ts";
import { pagerStyles as styles } from "../../shared/pager.ts";

import type { ListPage } from "./list-page.ts";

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
