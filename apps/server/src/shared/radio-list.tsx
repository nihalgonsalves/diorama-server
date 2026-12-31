import type { LucideIcon } from "lucide-react";
import { type ReactNode, useId } from "react";

import { css, cx } from "#styled-system/css";

import { focusRing } from "./focus-ring.ts";
import { iconStyle } from "./icon.ts";
import { thinScrollbar } from "./scrollbar.ts";

const styles = {
  root: css({ minWidth: "0", margin: "0", padding: "0", borderStyle: "none" }),
  legend: css({ padding: "0", marginBottom: "1", fontWeight: "medium" }),
  rows: css({
    maxHeight: "[14rem]",
    overflowY: "auto",
    ...thinScrollbar,
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-secondary",
    borderRadius: "lg",
  }),
  row: css({
    display: "flex",
    alignItems: "center",
    gap: "3",
    minHeight: "[2.75rem]",
    paddingBlock: "2",
    paddingInline: "3",
    cursor: "pointer",
    _hover: { background: "background-secondary" },
    "&:not(:last-child)": {
      borderBottomWidth: "regular",
      borderBottomStyle: "solid",
      borderBottomColor: "border-secondary",
    },
  }),
  radio: css({
    accentColor: "background-brand",
    flexShrink: "0",
    margin: "0",
    cursor: "pointer",
    _focusVisible: focusRing,
  }),
  icon: cx(iconStyle, css({ flexShrink: "0", color: "text-secondary" })),
  label: css({ flex: "1", minWidth: "0", overflowWrap: "anywhere" }),
  detail: css({
    flexShrink: "0",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
};

export type RadioOption<Value extends string> = {
  value: Value;
  label: ReactNode;
  detail?: string;
  Icon: LucideIcon;
};

export const RadioList = <Value extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: readonly RadioOption<Value>[];
  value: Value | undefined;
  onChange: (value: Value) => void;
}) => {
  const id = useId();
  return (
    <fieldset className={styles.root}>
      <legend className={styles.legend}>{legend}</legend>
      <div className={styles.rows}>
        {options.map(({ value: option, label, detail, Icon }) => (
          <label key={option} className={styles.row} htmlFor={`${id}-${option}`}>
            <input
              id={`${id}-${option}`}
              type="radio"
              name={id}
              className={styles.radio}
              aria-labelledby={`${id}-${option}-label`}
              aria-describedby={detail === undefined ? undefined : `${id}-${option}-detail`}
              checked={option === value}
              onChange={() => {
                onChange(option);
              }}
            />
            <Icon className={styles.icon} aria-hidden="true" />
            <span id={`${id}-${option}-label`} className={styles.label}>
              {label}
            </span>
            {detail !== undefined && (
              <span id={`${id}-${option}-detail`} className={styles.detail}>
                {detail}
              </span>
            )}
          </label>
        ))}
      </div>
    </fieldset>
  );
};
