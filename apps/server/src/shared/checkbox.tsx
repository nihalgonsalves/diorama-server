import { Check } from "lucide-react";
import type { ComponentProps } from "react";

import { css } from "#styled-system/css";

import { focusRing } from "./focus-ring.ts";

const styles = {
  root: css({ display: "inline-grid", placeItems: "center", flexShrink: "0" }),
  input: css({
    gridArea: "[1 / 1]",
    appearance: "none",
    width: "4",
    height: "4",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-primary",
    borderRadius: "xs",
    background: "background-primary",
    cursor: "pointer",
    _focusVisible: focusRing,
    _checked: { borderColor: "background-brand", background: "background-brand" },
  }),
  icon: css({
    gridArea: "[1 / 1]",
    display: "none",
    width: "3",
    height: "3",
    color: "text-on-brand",
    strokeWidth: "thick",
    pointerEvents: "none",
    "input:checked + &": { display: "block" },
  }),
};

export const Checkbox = (props: Omit<ComponentProps<"input">, "type" | "className">) => (
  <span className={styles.root}>
    <input type="checkbox" {...props} className={styles.input} />
    <Check className={styles.icon} />
  </span>
);
