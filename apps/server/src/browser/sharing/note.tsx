import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { iconStyle } from "../../shared/icon.ts";

const styles = {
  note: hstack({ gap: "2", alignItems: "flex-start" }),
  icon: css({ flexShrink: "0", marginTop: "0.5" }),
  text: css({ minWidth: "0", overflowWrap: "anywhere" }),
  hint: css({ color: "text-secondary" }),
  problem: css({ color: "text-danger" }),
};

export const Note = ({
  problem = false,
  role,
  children,
}: {
  problem?: boolean;
  role?: "alert";
  children: ReactNode;
}) => (
  <p role={role} className={cx(styles.note, problem ? styles.problem : styles.hint)}>
    <CircleAlert className={cx(iconStyle, styles.icon)} aria-hidden="true" />
    <span className={styles.text}>{children}</span>
  </p>
);
