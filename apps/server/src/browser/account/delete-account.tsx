"use client";

import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { ErrorMessage } from "../../shared/error-message.tsx";
import { inputStyle } from "../../shared/input.ts";
import { CardRow, CardRows, Section } from "../../shared/section.tsx";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { orpc } from "../api-client.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";

const phrase = "delete my account";

const styles = {
  explanation: css({ marginTop: "0", marginBottom: "3" }),
  list: css({ marginBlock: "3", paddingInlineStart: "4" }),
  label: css({ display: "block", color: "text-primary" }),
  input: css({ marginTop: "1", width: "full" }),
};

export const DeleteAccount = ({
  hasConfirmedAnotherAccount,
}: {
  hasConfirmedAnotherAccount: boolean;
}) => {
  const inputId = useId();
  const isHydrated = useIsHydrated();
  const [isAsking, setIsAsking] = useState(false);
  const [typed, setTyped] = useState("");
  const confirm = useMutation({
    mutationFn: async () => orpc.accountDeletion.confirmAtProvider.call(),
    onSuccess: ({ url }) => {
      window.location.assign(url);
    },
  });
  return (
    <Section heading="Delete account">
      <CardRows>
        <CardRow>
          <p className={styles.explanation}>
            Your account and dioramas are deleted permanently. You can’t undo this.
          </p>
          <button
            type="button"
            className={button({ variant: "danger" })}
            disabled={!isHydrated}
            onClick={() => {
              confirm.reset();
              setTyped("");
              setIsAsking(true);
            }}
          >
            Delete account…
          </button>
          <ErrorMessage
            message={
              hasConfirmedAnotherAccount
                ? "You confirmed with a different account, so nothing was deleted. Use the account that you’re signed in with here."
                : undefined
            }
          />
        </CardRow>
      </CardRows>
      <ConfirmDialog
        open={isAsking}
        title="Delete your account?"
        error={confirm.isError ? "Your account can’t be confirmed now. Try again." : undefined}
        isPending={confirm.isPending}
        confirmDisabled={confirm.isSuccess || typed.trim().toLowerCase() !== phrase}
        confirmLabel="Continue"
        pendingLabel="Continuing…"
        onConfirm={() => {
          confirm.mutate();
        }}
        onClose={() => {
          setIsAsking(false);
        }}
      >
        When you confirm your account with the provider that you sign in with, this happens, and you
        can’t undo it:
        <ul className={styles.list}>
          <li>You’re signed out everywhere, and your apps are disconnected.</li>
          <li>Nobody can open your dioramas any more, including people you shared them with.</li>
          <li>Your dioramas, comments and private page data are erased over the next few hours.</li>
          <li>
            What you wrote in the shared page data of other people’s dioramas stays, without your
            name.
          </li>
        </ul>
        <label className={styles.label} htmlFor={inputId}>
          Type “{phrase}” to continue
        </label>
        <input
          id={inputId}
          className={cx(inputStyle, styles.input)}
          value={typed}
          autoComplete="off"
          autoCapitalize="none"
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
      </ConfirmDialog>
    </Section>
  );
};
