import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { AppIcon } from "../browser/app-icon.tsx";

const styles = {
  nav: css({ display: "flex", minWidth: "0" }),
  home: cx(
    button({ variant: "link" }),
    css({
      gap: "2",
      maxWidth: "full",
      color: "text-primary",
      fontSize: "heading-xs",
      fontWeight: "medium",
    }),
  ),
  truncate: css({ truncate: true }),
};

export const HomeNav = ({
  appName,
  href,
  isHome = false,
}: {
  appName: string;
  href: string;
  isHome?: boolean;
}) => (
  <nav aria-label="Breadcrumb" className={styles.nav}>
    <a href={href} aria-current={isHome ? "page" : undefined} className={styles.home}>
      <AppIcon />
      <span className={styles.truncate}>{appName}</span>
    </a>
  </nav>
);
