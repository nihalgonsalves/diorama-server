import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { css } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";

import { iconStyle } from "./icon.ts";
import { CardRow } from "./section.tsx";

const styles = {
  row: hstack({ position: "relative", gap: "3", flexWrap: "wrap" }),
  icon: css({
    display: "grid",
    placeItems: "center",
    flexShrink: "0",
    width: "8",
    height: "8",
    borderRadius: "md",
    background: "background-secondary",
    color: "text-secondary",
  }),
  link: css({
    color: "[inherit]",
    textDecoration: "none",
    _hover: { textDecoration: "underline" },
    // The whole row opens the link.
    _after: { content: "''", position: "absolute", inset: "0" },
  }),
  content: css({ flex: "[1 1 8rem]", minWidth: "0" }),
  action: hstack({ gap: "3", marginInlineStart: "[auto]" }),
  nameLine: flex({ wrap: "wrap", align: "center", columnGap: "2", rowGap: "1" }),
  name: css({ minWidth: "0", fontWeight: "medium", overflowWrap: "anywhere" }),
  detail: css({
    marginTop: "0.5",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
};

export const ItemRow = ({
  icon: Icon,
  name,
  tags,
  detail,
  action,
  renderLink,
}: {
  icon?: LucideIcon;
  name: string;
  tags?: ReactNode;
  detail: ReactNode;
  action?: ReactNode;
  renderLink?: (props: { className: string; children: ReactNode }) => ReactNode;
}) => (
  <CardRow>
    <div className={styles.row}>
      {Icon && (
        <span className={styles.icon}>
          <Icon className={iconStyle} aria-hidden="true" />
        </span>
      )}
      <div className={styles.content}>
        <div className={styles.nameLine}>
          <bdi className={styles.name}>
            {renderLink ? renderLink({ className: styles.link, children: name }) : name}
          </bdi>
          {tags}
        </div>
        <div className={styles.detail}>{detail}</div>
      </div>
      {action !== undefined && <div className={styles.action}>{action}</div>}
    </div>
  </CardRow>
);
