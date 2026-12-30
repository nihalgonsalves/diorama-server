"use client";

import { Toast } from "@base-ui/react/toast";
import { CircleCheck, Info, OctagonX, X } from "lucide-react";
import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { iconStyle } from "../shared/icon.ts";
import { surfaceStyle } from "../shared/popover.ts";

const toastShownFor = Temporal.Duration.from({ seconds: 3 });
const actionToastShownFor = Temporal.Duration.from({ seconds: 8 });
const staysOpenTimeout = 0;

const styles = {
  viewport: css({
    position: "fixed",
    // Dialogs come later in the document and would cover the toasts.
    zIndex: "1",
    insetInline: "4",
    bottom: "4",
    marginInline: "auto",
    maxWidth: "[24rem]",
    // Unlike `outline`, which forced colours would show around the empty area.
    outlineStyle: "none",
    pointerEvents: "none",
    // Keeps them above the list while it fades.
    viewTransitionName: "toasts",
  }),
  toast: cx(
    surfaceStyle,
    css({
      "--peek": "token(spacing.3)",
      "--height": "var(--toast-frontmost-height, var(--toast-height))",
      "--scale": "calc(max(0, 1 - (var(--toast-index) * 0.1)))",
      "--shrink": "calc(1 - var(--scale))",
      position: "absolute",
      insetInline: "0",
      bottom: "0",
      zIndex: "[calc(1000 - var(--toast-index))]",
      height: "[var(--height)]",
      transformOrigin: "bottom",
      transform:
        "[translateY(calc(0px - (var(--toast-index) * var(--peek)) - (var(--shrink) * var(--height)))) scale(var(--scale))]",
      transition: "[transform 500ms cubic-bezier(0.22, 1, 0.36, 1), opacity 500ms, height 150ms]",
      pointerEvents: "auto",
      userSelect: "none",
      outline: "none",
      "&[data-limited]": { opacity: "0" },
      "&[data-starting-style], &[data-ending-style]:not([data-limited])": {
        transform: "[translateY(150%)]",
      },
    }),
  ),
  content: css({
    display: "flex",
    alignItems: "center",
    gap: "3",
    height: "full",
    overflow: "hidden",
    padding: "4",
    transition: "[opacity 250ms cubic-bezier(0.22, 1, 0.36, 1)]",
    "&[data-behind]": { opacity: "0" },
  }),
  title: css({ flex: "1", fontSize: "text-sm", lineHeight: "text-sm", fontWeight: "medium" }),
  error: css({ color: "text-danger" }),
};

const typeIcons = {
  success: <CircleCheck className={iconStyle} aria-hidden="true" />,
  error: <OctagonX className={cx(iconStyle, styles.error)} aria-hidden="true" />,
  info: <Info className={iconStyle} aria-hidden="true" />,
};

/** For the app's own pages: views run in hosts, which show their own notices. */
const toasts = Toast.createToastManager<{ icon: ReactNode }>();

export const notify = (
  title: string,
  {
    id,
    type = "success",
    action,
    staysOpen = false,
  }: {
    id?: string;
    type?: keyof typeof typeIcons;
    action?: { label: string; onClick: () => void };
    staysOpen?: boolean;
  } = {},
) => {
  toasts.add({
    ...(id !== undefined && { id }),
    title,
    type,
    data: { icon: typeIcons[type] },
    timeout: staysOpen
      ? staysOpenTimeout
      : (action ? actionToastShownFor : toastShownFor).total("milliseconds"),
    priority: type === "error" ? "high" : "low",
    ...(action && { actionProps: { children: action.label, onClick: action.onClick } }),
  });
};

const ToastList = () =>
  Toast.useToastManager<{ icon: ReactNode }>().toasts.map((toast) => (
    <Toast.Root key={toast.id} toast={toast} className={styles.toast}>
      <Toast.Content className={styles.content}>
        {toast.data?.icon}
        <Toast.Title className={styles.title}>{toast.title}</Toast.Title>
        {toast.actionProps && (
          <Toast.Action
            className={button({ variant: toast.type === "info" ? "primary" : undefined })}
          />
        )}
        {toast.timeout === staysOpenTimeout && (
          <Toast.Close className={button({ size: "icon", variant: "ghost" })} aria-label="Dismiss">
            <X className={iconStyle} />
          </Toast.Close>
        )}
      </Toast.Content>
    </Toast.Root>
  ));

export const Toasts = () => (
  <Toast.Provider toastManager={toasts}>
    <Toast.Portal>
      <Toast.Viewport className={styles.viewport}>
        <ToastList />
      </Toast.Viewport>
    </Toast.Portal>
  </Toast.Provider>
);
