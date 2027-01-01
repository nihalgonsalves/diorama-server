import { Dialog } from "@base-ui/react/dialog";
import { onOneLine } from "@diorama-server/core/auth/display-names";
import type { ViewDiagnostics, ViewErrorCode } from "@diorama-server/core/feedback/feedback-store";
import { useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtomValue, useSetAtom, useStore } from "jotai";
import { Check } from "lucide-react";
import { type Ref, type RefObject, useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import {
  maxFramedIn,
  maxNoteLength,
  maxUserAgentLength,
  submitViewFeedbackOutputSchema,
  viewFeedbackStatusSchema,
  viewNoteSchema,
} from "../../shared/feedback.ts";
import { iconStyle } from "../../shared/icon.ts";
import { reduceOrigin } from "../../shared/reduced-origin.ts";
import { TextField } from "../../shared/text-field.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { Fact, Facts, ViewDiagnosticFacts, viewErrorSentences } from "../view-report.tsx";
import { withVisibleCharacters } from "../visible-characters.ts";

import { callTool } from "./app.ts";
import {
  displayModeAtom,
  hostCapabilitiesAtom,
  hostDetailsAtom,
  themeAtom,
  type viewStore,
} from "./state.ts";

const styles = {
  action: css({ outline: "none" }),
  /** As tall as the button that it replaces. */
  sent: hstack({
    gap: "2",
    paddingBlock: "1",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "transparent",
    color: "text-secondary",
  }),
  text: css({ marginTop: "0", marginBottom: "3", color: "text-secondary" }),
  hint: css({
    marginTop: "1",
    marginBottom: "3",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
  alsoSent: css({ marginBlock: "0", color: "text-secondary" }),
  summary: css({ marginTop: "1", cursor: "pointer" }),
  /** The margin makes the view tall enough to leave space below the dialog. */
  dialog: cx(dialogStyles.dialog, css({ marginBottom: "8", paddingBottom: "0" })),
  actions: cx(
    dialogStyles.actions,
    css({
      position: "sticky",
      bottom: "0",
      marginTop: "0",
      paddingBlock: "4",
      background: "background-primary",
    }),
  ),
  everything: css({
    marginTop: "2",
    padding: "2",
    maxHeight: "[12rem]",
    overflowY: "auto",
    borderRadius: "md",
    background: "background-secondary",
  }),
};

const reportedCodesAtom = atom<readonly ViewErrorCode[]>([]);

export type OpenReport = { code: ViewErrorCode; readBy: string };

export type Reporting =
  | { type: "unavailable" }
  | { type: "available"; report: OpenReport }
  | { type: "sent" };

export const useReporting = (code: ViewErrorCode | undefined): Reporting => {
  const canCallTools = useAtomValue(hostCapabilitiesAtom)?.serverTools !== undefined;
  const reported = useAtomValue(reportedCodesAtom);
  const status = useQuery({
    queryKey: ["view-feedback-status"],
    queryFn: async () => viewFeedbackStatusSchema.parse(await callTool("view_feedback_status", {})),
    enabled: code !== undefined && canCallTools,
    networkMode: "always",
    retry: false,
    staleTime: Infinity,
  });
  if (code === undefined) return { type: "unavailable" };
  if (reported.includes(code)) return { type: "sent" };
  return status.data?.available === true
    ? { type: "available", report: { code, readBy: status.data.read_by } }
    : { type: "unavailable" };
};

export const ReportAction = ({
  ref,
  reporting,
  onOpen,
}: {
  ref: Ref<HTMLDivElement>;
  reporting: Reporting;
  onOpen: (report: OpenReport) => void;
}) => {
  if (reporting.type === "unavailable") return null;
  return (
    <div ref={ref} className={styles.action} tabIndex={-1}>
      {reporting.type === "sent" ? (
        <output className={styles.sent}>
          <Check className={iconStyle} aria-hidden="true" />
          Report sent
        </output>
      ) : (
        <button
          type="button"
          className={button()}
          onClick={() => {
            onOpen(reporting.report);
          }}
        >
          Report a problem
        </button>
      )}
    </div>
  );
};

const collectDiagnostics = (store: typeof viewStore): ViewDiagnostics => ({
  ...store.get(hostDetailsAtom),
  display_mode: store.get(displayModeAtom),
  theme: store.get(themeAtom) ?? null,
  view_width: window.innerWidth,
  view_height: window.innerHeight,
  user_agent: onOneLine(navigator.userAgent).slice(0, maxUserAgentLength),
  framed_in:
    "ancestorOrigins" in window.location
      ? [
          ...new Set(
            [window.location.origin, ...window.location.ancestorOrigins].map(reduceOrigin),
          ),
        ].slice(0, maxFramedIn)
      : null,
});

export const ReportDialog = ({
  code,
  readBy,
  actionRef,
  onClose,
}: OpenReport & { actionRef: RefObject<HTMLDivElement | null>; onClose: () => void }) => {
  const store = useStore();
  const [diagnostics] = useState(() => collectDiagnostics(store));
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string>();
  const setReported = useSetAtom(reportedCodesAtom);
  const guard = useStolenClickGuard();
  const sending = useMutation({
    networkMode: "always",
    mutationFn: async (checkedNote: string) =>
      submitViewFeedbackOutputSchema.parse(
        await callTool("view_feedback_submit", {
          view_error: code,
          ...(checkedNote !== "" && { note: checkedNote }),
          diagnostics,
        }),
      ),
    onSuccess: ({ status }) => {
      if (status === "not-sent") return;
      setReported((reported) => [...reported, code]);
      onClose();
    },
  });
  const send = () => {
    const checked = viewNoteSchema.safeParse(note);
    setNoteError(checked.error?.issues[0]?.message);
    if (checked.success) sending.mutate(checked.data);
  };
  const failure = sending.isError
    ? "The report couldn’t be sent."
    : sending.data?.status === "not-sent"
      ? "The report wasn’t sent. This app may no longer be allowed to send feedback, or you sent too many reports in the last hour."
      : undefined;
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !sending.isPending) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogStyles.backdrop} />
        <Dialog.Popup
          className={styles.dialog}
          // The report's action outlives its button, which “Report sent” replaces as this closes.
          finalFocus={actionRef}
        >
          <Dialog.Title className={dialogStyles.title}>Report a problem</Dialog.Title>
          <Dialog.Description className={styles.text}>
            This report goes to <bdi>{withVisibleCharacters(readBy)}</bdi>. It’s sent without your
            name or account.
          </Dialog.Description>
          <TextField
            label="What happened? (optional)"
            value={note}
            error={noteError}
            maxLength={maxNoteLength}
            textareaRows={3}
            disabled={sending.isPending}
            onValueChange={(next) => {
              setNote(next);
              setNoteError(undefined);
            }}
          />
          <p className={styles.hint}>Leave out names and anything private from the page.</p>
          <p className={styles.alsoSent}>
            Technical details about the error, this app, and your browser are sent too.
          </p>
          <details>
            <summary className={styles.summary}>See everything that’s sent</summary>
            <section
              className={styles.everything}
              aria-label="Everything that’s sent"
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrolls by keyboard
              tabIndex={0}
            >
              <Facts>
                <Fact label="What happened">What you write above, if anything</Fact>
                <Fact label="Problem">
                  {viewErrorSentences[code]} ({code})
                </Fact>
                <ViewDiagnosticFacts diagnostics={diagnostics} />
                <Fact label="Added by the server">
                  The time, the server’s version, and your connected app’s name, version, and
                  supported MCP features
                </Fact>
              </Facts>
            </section>
          </details>
          <ErrorMessage message={failure} />
          <div className={styles.actions}>
            <Dialog.Close className={button()} disabled={sending.isPending}>
              Cancel
            </Dialog.Close>
            <button
              type="button"
              className={button({ variant: "primary" })}
              disabled={sending.isPending || guard === "waiting"}
              onClick={send}
            >
              {sending.isPending ? "Sending…" : "Send report"}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
