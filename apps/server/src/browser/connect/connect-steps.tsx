import { Dialog } from "@base-ui/react/dialog";
import { ExternalLink } from "lucide-react";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import { iconStyle } from "../../shared/icon.ts";
import type { ConnectStep } from "../../shared/supported-apps.ts";
import { CopyField } from "../copy-field.tsx";

import { stepNumberStyle } from "./step-number.ts";

const styles = {
  title: cx(dialogStyles.title, css({ marginBottom: "0" })),
  steps: flex({ direction: "column", gap: "6", margin: "0", padding: "0", listStyle: "none" }),
  step: flex({ gap: "3" }),
  content: flex({
    direction: "column",
    align: "flex-start",
    gap: "2",
    flex: "1",
    minWidth: "0",
  }),
  heading: css({ fontWeight: "medium" }),
  text: css({ margin: "0", color: "text-secondary" }),
};

export const ConnectSteps = ({
  name,
  steps,
  onClose,
}: {
  name: string;
  steps: ConnectStep[];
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
        <Dialog.Title className={styles.title}>Connect {name}</Dialog.Title>
        <ol className={styles.steps}>
          {steps.map(({ heading, text, copy, open }, index) => (
            <li key={heading} className={styles.step}>
              <span className={stepNumberStyle()} aria-hidden="true">
                {index + 1}
              </span>
              <div className={styles.content}>
                <div className={styles.heading}>{heading}</div>
                {text !== undefined && <p className={styles.text}>{text}</p>}
                {copy !== undefined && <CopyField value={copy} />}
                {open && (
                  <a className={button()} href={open.url} target="_blank" rel="noopener noreferrer">
                    {open.label}
                    <ExternalLink className={iconStyle} aria-hidden="true" />
                  </a>
                )}
              </div>
            </li>
          ))}
        </ol>
        <div className={dialogStyles.actions}>
          <Dialog.Close className={button()}>Done</Dialog.Close>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
);
