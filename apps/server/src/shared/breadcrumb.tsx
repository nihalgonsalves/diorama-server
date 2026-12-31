import { Popover } from "@base-ui/react/popover";
import { History } from "lucide-react";
import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { iconStyle } from "./icon.ts";
import { opensElsewhere } from "./links.ts";
import { NotLatestWithHistory } from "./not-latest-with-history.tsx";
import { surfaceStyle } from "./popover.ts";

export type Home = {
  label: string;
  render: (props: { className: string; children: ReactNode }) => ReactNode;
};

const styles = {
  root: hstack({ gap: "1", minWidth: "0" }),
  list: hstack({
    gap: "2",
    minWidth: "0",
    padding: "0",
    listStyle: "none",
    fontSize: "heading-xs",
    lineHeight: "heading-xs",
    fontWeight: "medium",
    color: "text-secondary",
  }),
  item: css({ display: "flex", minWidth: "0" }),
  homeItem: css({ display: "flex", flexShrink: "0" }),
  ancestor: css({ flexShrink: "100" }),
  collapsed: css({ _narrow: { display: "none" } }),
  home: cx(
    button({ variant: "link" }),
    css({
      gap: "2",
      fontSize: "heading-xs",
      fontWeight: "medium",
      _hover: { color: "text-primary" },
    }),
  ),
  arrow: css({ display: "none", _narrow: { display: "inline" } }),
  upLabel: css({ _narrow: { srOnly: true } }),
  homeLabel: css({ maxWidth: "[12rem]", truncate: true }),
  separator: css({ color: "text-tertiary", fontWeight: "normal", _narrow: { display: "none" } }),
  current: css({ truncate: true, color: "text-primary" }),
  titleLink: cx(
    button({ variant: "link" }),
    css({
      minWidth: "0",
      fontSize: "heading-xs",
      fontWeight: "medium",
      _hover: { color: "text-primary" },
    }),
  ),
  currentTitle: css({ color: "text-primary" }),
  pageLoading: css({
    display: "flex",
    alignItems: "center",
    gap: "2",
    animation: "[appear 0.2s 0.2s backwards]",
  }),
  pageLoadingName: css({
    width: "[6rem]",
    height: "3",
    borderRadius: "sm",
    background: "background-tertiary",
  }),
  truncated: css({ truncate: true }),
  notLatest: css({ flexShrink: "0", color: "text-secondary" }),
  archived: css({
    flexShrink: "0",
    paddingInline: "2",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-secondary",
    borderRadius: "full",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
  notLatestPopup: cx(surfaceStyle, css({ paddingBlock: "1", paddingInline: "2", outline: "none" })),
};

const notLatestLabel = "Not the latest version";

const NotLatest = () => (
  <Popover.Root>
    <Popover.Trigger
      openOnHover
      delay={0}
      className={cx(button({ size: "icon", variant: "ghost" }), styles.notLatest)}
      aria-label={notLatestLabel}
    >
      <History className={iconStyle} />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner sideOffset={4}>
        <Popover.Popup className={styles.notLatestPopup}>{notLatestLabel}</Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
);

/** Leads to the diorama's entry page, in place of the page shown. */
export type EntryLink = {
  href: string;
  show: () => void;
  /** For hosts that open links themselves, such as chats that sandbox new windows. */
  openElsewhere?: (() => void) | undefined;
};
/** Away from the entry page; without a path for pages that don't say which they are. */
export type Subpage = { path: string | undefined };

const upArrow = (
  <span aria-hidden="true" className={styles.arrow}>
    ←
  </span>
);

const LinkCrumb = ({ crumb, isCollapsed }: { crumb: Home; isCollapsed: boolean }) => (
  <>
    <li className={cx(styles.homeItem, isCollapsed && styles.collapsed)}>
      {crumb.render({
        className: styles.home,
        children: (
          <>
            {upArrow}
            <span className={cx(styles.upLabel, styles.homeLabel)}>{crumb.label}</span>
          </>
        ),
      })}
    </li>
    <li role="presentation" aria-hidden="true" className={styles.separator}>
      /
    </li>
  </>
);

export const Breadcrumb = ({
  title,
  home,
  parent,
  entryLink,
  subpage,
  loading,
  notLatest = false,
  showHistory,
  archived = false,
  menu,
}: {
  title: string;
  home?: Home | undefined;
  parent?: Home | undefined;
  entryLink?: EntryLink | undefined;
  subpage?: Subpage | undefined;
  loading?: Subpage | undefined;
  notLatest?: boolean | undefined;
  showHistory?: (() => void) | undefined;
  archived?: boolean | undefined;
  menu?: ReactNode;
}) => (
  <div className={styles.root}>
    <nav aria-label="Breadcrumb" className={styles.item}>
      <ol className={styles.list}>
        {home && <LinkCrumb crumb={home} isCollapsed={(parent ?? subpage) !== undefined} />}
        {parent && <LinkCrumb crumb={parent} isCollapsed={subpage !== undefined} />}
        <li className={cx(styles.item, subpage && styles.ancestor)}>
          {entryLink ? (
            <a
              href={entryLink.href}
              className={cx(styles.titleLink, !subpage && styles.currentTitle)}
              aria-current={subpage || loading ? undefined : "page"}
              title={title}
              onClick={(event) => {
                const elsewhere = opensElsewhere(event);
                if (elsewhere && !entryLink.openElsewhere) return;
                event.preventDefault();
                if (elsewhere) entryLink.openElsewhere?.();
                else entryLink.show();
              }}
            >
              {subpage && upArrow}
              <span className={cx(styles.truncated, subpage && styles.upLabel)}>{title}</span>
            </a>
          ) : (
            <span aria-current="page" className={styles.current} title={title}>
              {title}
            </span>
          )}
        </li>
        {loading?.path !== undefined && (
          <li role="presentation" aria-hidden="true" className={styles.pageLoading}>
            <span className={styles.separator}>/</span>
            <span className={styles.pageLoadingName} />
          </li>
        )}
        {subpage && (
          <>
            <li role="presentation" aria-hidden="true" className={styles.separator}>
              /
            </li>
            <li className={styles.item}>
              <span aria-current="page" className={styles.current} title={subpage.path}>
                {subpage.path ?? "Other page"}
              </span>
            </li>
          </>
        )}
      </ol>
    </nav>
    {archived && <span className={styles.archived}>Archived</span>}
    {notLatest &&
      (showHistory ? (
        <NotLatestWithHistory
          label={notLatestLabel}
          className={styles.notLatest}
          showHistory={showHistory}
        />
      ) : (
        <NotLatest />
      ))}
    {menu}
  </div>
);
