import type { ReactNode } from "react";

import { css } from "#styled-system/css";
import { hstack, vstack } from "#styled-system/patterns";

import type { PublishedVersionEntry } from "../../shared/diorama-tools.ts";
import { focusRing } from "../../shared/focus-ring.ts";
import { timeAgo } from "../../shared/time-ago.ts";

export const insetFocusRing = {
  ...focusRing,
  outlineOffset: "[calc(var(--border-width-thick) * -1)]",
} as const;

const styles = {
  list: css({
    flexShrink: "1",
    minHeight: "[9rem]",
    overflowY: "auto",
    padding: "0",
    margin: "0",
    listStyle: "none",
  }),
  entry: css({
    display: "grid",
    gridTemplateColumns: "[auto minmax(0, 1fr)]",
    columnGap: "2",
  }),
  rail: css({
    position: "relative",
    width: "3",
    _before: {
      content: "''",
      position: "absolute",
      insetBlock: "0",
      insetInlineStart: "[calc(50% - var(--border-width-thick) / 2)]",
      width: "[var(--border-width-thick)]",
      background: "border-primary",
    },
    "li:first-child > &": { _before: { top: "4" } },
    "li:last-child > &": { _before: { bottom: "[calc(100% - token(spacing.4))]" } },
  }),
  dot: css({
    position: "absolute",
    top: "3",
    insetInline: "0",
    boxSizing: "border-box",
    width: "3",
    height: "3",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "background-primary",
    borderRadius: "full",
    background: "text-disabled",
    boxShadow: "[0 0 0 token(spacing.1) var(--color-background-primary)]",
    "[data-viewing] > * > &": {
      background:
        "[color-mix(in oklch, var(--color-background-brand), var(--color-text-on-brand) 35%)]",
    },
  }),
  card: css({
    borderRadius: "lg",
    _hover: { background: "background-secondary" },
    "[data-confirming] > &": { background: "background-secondary" },
  }),
  row: hstack({ gap: "0", paddingInlineEnd: "1" }),
  version: vstack({
    flex: "1",
    alignItems: "flex-start",
    gap: "0",
    minWidth: "0",
    paddingBlock: "2",
    paddingInline: "3",
    borderStyle: "none",
    borderRadius: "lg",
    background: "background-ghost",
    color: "text-primary",
    font: "inherit",
    fontWeight: "medium",
    textAlign: "start",
    cursor: "pointer",
    _focusVisible: insetFocusRing,
  }),
  number: hstack({ gap: "2" }),
  tag: css({
    paddingInline: "2",
    borderRadius: "full",
    background: "background-tertiary",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    fontWeight: "normal",
  }),
  detail: css({
    maxWidth: "full",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    fontWeight: "normal",
    overflowWrap: "anywhere",
  }),
};

export const VersionList = ({ children }: { children: ReactNode }) => (
  <ul className={styles.list} aria-label="Versions">
    {children}
  </ul>
);

export const VersionItem = ({
  version,
  isLatest,
  isShown,
  isConfirming,
  disabled,
  now,
  onOpen,
  action,
  children,
}: {
  version: Pick<PublishedVersionEntry, "number" | "publisher" | "created_at">;
  isLatest: boolean;
  isShown: boolean;
  isConfirming?: boolean;
  disabled?: boolean;
  now: Temporal.Instant;
  onOpen: () => void;
  action?: ReactNode;
  children?: ReactNode;
}) => (
  <li
    className={styles.entry}
    data-viewing={isShown ? "" : undefined}
    data-confirming={isConfirming ? "" : undefined}
  >
    <div className={styles.rail}>
      <span className={styles.dot} />
    </div>
    <div className={styles.card}>
      <div className={styles.row}>
        <button
          type="button"
          className={styles.version}
          aria-current={isShown ? "true" : undefined}
          disabled={disabled}
          onClick={onOpen}
        >
          <span className={styles.number}>
            Version {version.number} {isLatest && <span className={styles.tag}>Latest</span>}{" "}
            {isShown && <span className={styles.tag}>Viewing</span>}
          </span>{" "}
          <span className={styles.detail}>
            Published by {version.publisher}{" "}
            <time dateTime={version.created_at}>{timeAgo(version.created_at, now)}</time>
          </span>
        </button>
        {action}
      </div>
      {children}
    </div>
  </li>
);
