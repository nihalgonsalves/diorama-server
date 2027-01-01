import { ExternalLink } from "lucide-react";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { iconStyle } from "../shared/icon.ts";
import type { InstructionStep } from "../shared/supported-apps.ts";

import { CopyField } from "./copy-field.tsx";
import { stepNumberStyle } from "./step-number.ts";

const styles = {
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

export const StepContent = ({ step: { heading, text, copy, open } }: { step: InstructionStep }) => (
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
);

export const StepList = ({ steps }: { steps: InstructionStep[] }) => (
  <ol className={styles.steps}>
    {steps.map((step, index) => (
      <li key={step.heading} className={styles.step}>
        <span className={stepNumberStyle()} aria-hidden="true">
          {index + 1}
        </span>
        <StepContent step={step} />
      </li>
    ))}
  </ol>
);
