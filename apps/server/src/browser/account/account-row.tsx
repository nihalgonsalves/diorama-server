import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";
import { CardRow } from "../../shared/section.tsx";

const styles = {
  row: hstack({ gap: "3" }),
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
  details: css({ flex: "1", minWidth: "0" }),
  nameLine: flex({ wrap: "wrap", align: "center", columnGap: "2", rowGap: "1" }),
  name: css({ minWidth: "0", fontWeight: "medium", overflowWrap: "anywhere" }),
  activity: css({
    marginTop: "0.5",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
};

export const quietButton = cx(button({ variant: "ghost" }), css({ flexShrink: "0" }));

export const AccountRow = ({
  icon: Icon,
  name,
  tags,
  activity,
  action,
}: {
  icon: LucideIcon;
  name: string;
  tags: ReactNode;
  activity: string;
  action: ReactNode;
}) => (
  <CardRow>
    <div className={styles.row}>
      <span className={styles.icon}>
        <Icon className={iconStyle} aria-hidden="true" />
      </span>
      <div className={styles.details}>
        <div className={styles.nameLine}>
          <bdi className={styles.name}>{name}</bdi>
          {tags}
        </div>
        <div className={styles.activity}>{activity}</div>
      </div>
      {action}
    </div>
  </CardRow>
);
