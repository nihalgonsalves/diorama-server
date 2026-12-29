import { useMutation } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { Fragment, type ReactNode, useState } from "react";

import { css } from "#styled-system/css";

import { locale } from "../../shared/locale.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { splitLongBlanks, withVisibleCharacters } from "../visible-characters.ts";

import { type HeldMessage, heldMessageAtom } from "./held-message.ts";

const styles = {
  text: css({
    display: "block",
    boxSizing: "border-box",
    width: "full",
    marginTop: "3",
    marginBottom: "2",
    padding: "2",
    maxHeight: "[10rem]",
    overflowY: "auto",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-secondary",
    borderRadius: "md",
    background: "background-secondary",
    color: "text-primary",
  }),
  blanks: css({
    display: "inline-block",
    paddingInline: "2",
    borderRadius: "md",
    background: "background-tertiary",
    color: "text-secondary",
  }),
};

const isAtEnd = ({ scrollTop, clientHeight, scrollHeight }: HTMLElement) =>
  scrollTop + clientHeight >= scrollHeight - 1;

const HeldMessageDialog = ({ message }: { message: HeldMessage }) => {
  const guard = useStolenClickGuard();
  const [seenToEnd, setSeenToEnd] = useState(false);
  const noteIfAtEnd = (element: HTMLElement) => {
    if (element.clientHeight > 0 && isAtEnd(element)) setSeenToEnd(true);
  };
  const sending = useMutation({ mutationFn: message.send });
  const text = message.content.map((block) => block.text).join("\n");
  return (
    <ConfirmDialog
      open
      title="Send this page's message to the chat?"
      error={sending.isError ? "The message couldn't be sent." : undefined}
      isPending={sending.isPending}
      confirmDisabled={guard === "waiting" || !seenToEnd}
      confirmLabel="Send"
      confirmVariant="primary"
      pendingLabel="Sending…"
      onConfirm={() => {
        sending.mutate();
      }}
      onClose={message.refuse}
    >
      This page has content or data from <strong>{withVisibleCharacters(message.author)}</strong>.
      If you send this text, the agent in this chat reads it and can act on it:
      <section
        ref={(element) => {
          if (element) noteIfAtEnd(element);
        }}
        className={styles.text}
        aria-label="Message"
        dir="auto"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrolls by keyboard, and keeps the dialog's first focus off its buttons
        tabIndex={0}
        onScroll={(event) => {
          noteIfAtEnd(event.currentTarget);
        }}
      >
        {splitLongBlanks(text).map((part) =>
          part.blanks === undefined ? (
            withVisibleCharacters(part.text)
          ) : (
            <Fragment key={part.start}>
              <span className={styles.blanks}>{part.blanks} spaces or line breaks</span>
              {"\n"}
            </Fragment>
          ),
        )}
      </section>
      {text.length.toLocaleString(locale)} characters.
      {!seenToEnd && " Scroll to the end of the message to send it."}
    </ConfirmDialog>
  );
};

export const PageMessageDialog = () => {
  const message = useAtomValue(heldMessageAtom);
  return message && <HeldMessageDialog key={message.id} message={message} />;
};

/** Popovers are in the top layer, and the page can open and place the comment composer: it could cover the dialog. */
export const HiddenBehindPageMessage = ({ children }: { children: ReactNode }) => (
  <div hidden={useAtomValue(heldMessageAtom) !== undefined}>{children}</div>
);
