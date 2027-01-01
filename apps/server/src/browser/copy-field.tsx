"use client";

import { useMutation } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { ErrorMessage } from "../shared/error-message.tsx";
import { iconStyle } from "../shared/icon.ts";
import { useIsHydrated } from "../shared/use-is-hydrated.ts";

const styles = {
  field: hstack({
    gap: "2",
    width: "full",
    paddingBlock: "1",
    paddingInlineStart: "3",
    paddingInlineEnd: "1",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-primary",
    borderRadius: "md",
  }),
  value: css({
    flex: "1",
    minWidth: "0",
    overflowWrap: "anywhere",
    whiteSpace: "pre-wrap",
    userSelect: "all",
  }),
  copy: cx(button({ variant: "ghost" }), css({ flexShrink: "0" })),
};

export const CopyField = ({ value }: { value: string }) => {
  const isHydrated = useIsHydrated();
  const copy = useMutation({
    mutationFn: async () => navigator.clipboard.writeText(value),
    networkMode: "always",
  });
  const CopyIcon = copy.isSuccess ? Check : Copy;
  return (
    <>
      <div className={styles.field}>
        <code className={styles.value}>{value}</code>
        <button
          type="button"
          className={styles.copy}
          disabled={!isHydrated}
          onClick={() => {
            copy.mutate();
          }}
        >
          <CopyIcon className={iconStyle} aria-hidden="true" />
          <span aria-live="polite">{copy.isSuccess ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <ErrorMessage
        message={copy.isError ? "Couldn’t copy. Select the text instead." : undefined}
      />
    </>
  );
};
