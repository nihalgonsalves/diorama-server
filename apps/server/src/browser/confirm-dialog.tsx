import { AlertDialog } from "@base-ui/react/alert-dialog";
import type { ReactNode } from "react";

import { button } from "#styled-system/recipes";

import { dialogStyles as styles } from "../shared/dialog.ts";
import { ErrorMessage } from "../shared/error-message.tsx";

/** Stays open while the action runs, to show if it fails. */
export const ConfirmDialog = ({
  open,
  title,
  children,
  error,
  isPending,
  confirmDisabled = false,
  confirmLabel,
  confirmVariant = "danger",
  pendingLabel,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  error: string | undefined;
  isPending: boolean;
  confirmDisabled?: boolean;
  confirmLabel: string;
  confirmVariant?: "danger" | "primary";
  pendingLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) => (
  <AlertDialog.Root
    open={open}
    onOpenChange={(nextOpen) => {
      if (!nextOpen && !isPending) onClose();
    }}
  >
    <AlertDialog.Portal>
      <AlertDialog.Backdrop forceRender className={styles.backdrop} />
      <AlertDialog.Popup className={styles.dialog}>
        <AlertDialog.Title className={styles.title}>{title}</AlertDialog.Title>
        {children !== undefined && (
          <AlertDialog.Description render={<div />} className={styles.description}>
            {children}
          </AlertDialog.Description>
        )}
        <ErrorMessage message={error} />
        <div className={styles.actions}>
          <AlertDialog.Close className={button()} disabled={isPending}>
            Cancel
          </AlertDialog.Close>
          <button
            type="button"
            className={button({ variant: confirmVariant })}
            disabled={isPending || confirmDisabled}
            onClick={onConfirm}
          >
            {isPending ? pendingLabel : confirmLabel}
          </button>
        </div>
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  </AlertDialog.Root>
);
