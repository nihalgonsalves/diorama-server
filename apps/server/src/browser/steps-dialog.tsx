import { Dialog } from "@base-ui/react/dialog";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../shared/dialog.ts";
import type { InstructionStep } from "../shared/supported-apps.ts";

import { StepList } from "./step-list.tsx";

const styles = {
  title: cx(dialogStyles.title, css({ marginBottom: "0" })),
};

export const StepsDialog = ({
  title,
  steps,
  onClose,
}: {
  title: string;
  steps: InstructionStep[];
  onClose: () => void;
}) => (
  <Dialog.Root
    open
    onOpenChange={(open) => {
      if (!open) onClose();
    }}
  >
    <Dialog.Portal>
      <Dialog.Backdrop className={dialogStyles.backdrop} />
      <Dialog.Popup className={dialogStyles.wideDialog}>
        <Dialog.Title className={styles.title}>{title}</Dialog.Title>
        <StepList steps={steps} />
        <div className={dialogStyles.actions}>
          <Dialog.Close className={button()}>Done</Dialog.Close>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
);
