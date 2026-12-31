import { Field } from "@base-ui/react/field";
import type { ComponentProps } from "react";

import { css, cx } from "#styled-system/css";

import { ErrorMessage } from "./error-message.tsx";
import { inputStyle } from "./input.ts";

const styles = {
  root: css({ display: "flex", flexDirection: "column", gap: "1" }),
  label: css({ color: "text-primary", fontWeight: "medium" }),
  textarea: css({ resize: "vertical" }),
};

export const TextField = ({
  label,
  error,
  textareaRows,
  ...control
}: Omit<ComponentProps<typeof Field.Control>, "render" | "className" | "style"> & {
  label: string;
  error?: string | undefined;
  textareaRows?: number;
}) => (
  <Field.Root className={styles.root} invalid={error !== undefined}>
    <Field.Label className={styles.label}>{label}</Field.Label>
    <Field.Control
      {...control}
      {...(textareaRows !== undefined && { render: <textarea rows={textareaRows} /> })}
      className={cx(inputStyle, textareaRows !== undefined && styles.textarea)}
    />
    {error !== undefined && (
      <Field.Error match>
        <ErrorMessage message={error} />
      </Field.Error>
    )}
  </Field.Root>
);
