import { commentLimits } from "@diorama-server/protocol/comment-limits";
import type { KeyboardEvent, Ref } from "react";

import { css } from "#styled-system/css";

const bodyStyle = css({
  width: "full",
  minHeight: "[4rem]",
  padding: "2",
  borderWidth: "regular",
  borderStyle: "solid",
  borderColor: "border-primary",
  borderRadius: "md",
  background: "background-ghost",
  color: "inherit",
  font: "inherit",
  resize: "vertical",
  fieldSizing: "content",
});

/**
 * Views may be framed without `allow-forms`, where submitting a form does nothing: buttons and
 * Ctrl/⌘+Enter act directly instead.
 */
const saveOnShortcut = (save: () => void) => (event: KeyboardEvent) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    save();
  }
};

export const BodyField = ({
  ref,
  label,
  placeholder,
  busy,
  onSave,
}: {
  ref: Ref<HTMLTextAreaElement>;
  label: string;
  placeholder: string;
  busy: boolean;
  onSave: () => void;
}) => (
  <textarea
    ref={ref}
    className={bodyStyle}
    name="body"
    required
    readOnly={busy}
    aria-busy={busy}
    maxLength={commentLimits.maxBodyLength}
    aria-label={label}
    placeholder={placeholder}
    onKeyDown={saveOnShortcut(onSave)}
  />
);
