import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "waku/router/client";

import { iconStyle } from "../shared/icon.ts";
import { pagerStyles as styles } from "../shared/pager.ts";

type Path = `/${string}`;

const Step = ({ to, children }: { to: Path | undefined; children: ReactNode }) =>
  to === undefined ? (
    <button type="button" aria-disabled="true" className={styles.step}>
      {children}
    </button>
  ) : (
    <Link to={to} scroll className={styles.step}>
      {children}
    </Link>
  );

export const PageLinks = ({
  page,
  hasNext,
  pathOf,
}: {
  page: number;
  hasNext: boolean;
  pathOf: (page: number) => Path;
}) =>
  (page > 1 || hasNext) && (
    <nav aria-label="Pages" className={styles.pager}>
      <Step to={page > 1 ? pathOf(page - 1) : undefined}>
        <ChevronLeft className={iconStyle} />
        Previous
      </Step>
      <span className={styles.range}>Page {page}</span>
      <Step to={hasNext ? pathOf(page + 1) : undefined}>
        Next
        <ChevronRight className={iconStyle} />
      </Step>
    </nav>
  );
