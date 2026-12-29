import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";

import { css, cx } from "#styled-system/css";
import { button, type ButtonVariantProps } from "#styled-system/recipes";

import { iconStyle } from "../shared/icon.ts";

const styles = {
  root: css({ position: "relative" }),
  unavailable: css({ color: "text-disabled", _hover: { color: "text-disabled" } }),
  unavailablePrimary: css({
    borderColor: "border-disabled",
    background: "background-disabled",
    _hover: { background: "background-disabled" },
  }),
  content: css({ display: "contents" }),
  /** `visibility: hidden` would remove the button's accessible name. */
  contentBehindSpinner: css({ display: "inline-flex", opacity: "0" }),
  spinner: css({
    position: "absolute",
    inset: "0",
    margin: "auto",
    animation: "[spin 0.8s linear infinite]",
    _motionReduce: { animation: "none" },
  }),
};

/** Base UI's `focusableWhenDisabled` would also keep Escape from closing the popover around it. */
export const PendingButton = ({
  pending = false,
  disabled = false,
  size,
  variant,
  className,
  onClick,
  children,
  ...props
}: ComponentProps<"button"> & ButtonVariantProps & { pending?: boolean }) => {
  const unavailable = disabled && !pending;
  return (
    <button
      {...props}
      type="button"
      className={cx(
        button({ size, variant }),
        styles.root,
        unavailable && styles.unavailable,
        unavailable && variant === "primary" && styles.unavailablePrimary,
        className,
      )}
      aria-disabled={disabled || pending}
      aria-busy={pending}
      onClick={disabled || pending ? undefined : onClick}
    >
      <span className={pending ? styles.contentBehindSpinner : styles.content}>{children}</span>
      {pending && <LoaderCircle className={cx(iconStyle, styles.spinner)} />}
    </button>
  );
};
