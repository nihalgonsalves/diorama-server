import { mayResolveThread } from "@diorama-server/core/auth/diorama-actions";
import { inQuotes } from "@diorama-server/core/auth/display-names";
import type { TypeId } from "@diorama-server/core/type-ids";
import { Trash2 } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import type { Reply, Thread } from "../../shared/comments.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { locale } from "../../shared/locale.ts";

import { BodyField } from "./body-field.tsx";
import { useComments, useCommentsValue } from "./comments-context.ts";
import {
  currentThreadAtom,
  markerStatusAtom,
  mayCommentAtom,
  numberOfAtom,
  openMarkerIdAtom,
  roleAtom,
  unsentThreadIdAtom,
  viewedVersionIdAtom,
} from "./state.ts";
import { sharedStyles } from "./styles.ts";
import { anchorTitle, isUnresolved, withChangedNote } from "./thread-text.ts";
import { useWriteState } from "./writes.ts";

const notSentToAgent = "Your comment was saved, but it couldn't be sent to the agent.";

const styles = {
  originalQuote: css({
    marginTop: "0",
    marginBottom: "2",
    marginInline: "0",
    paddingLeft: "2",
    borderLeftWidth: "thick",
    borderLeftStyle: "solid",
    borderLeftColor: "border-primary",
    color: "text-secondary",
    fontSize: "text-xs",
    lineClamp: "3",
  }),
  belowOpenMarker: css({
    positionAnchor: "--comments-open-marker",
    positionArea: "bottom span-right",
  }),
  comment: css({
    paddingBlock: "2",
    borderTopWidth: "regular",
    borderTopStyle: "solid",
    borderTopColor: "border-secondary",
    _first: { borderTopStyle: "none", paddingTop: "0" },
  }),
  commentHeader: hstack({
    gap: "1",
    alignItems: "baseline",
    marginBottom: "0.5",
    fontSize: "text-xs",
  }),
  author: css({ fontWeight: "semibold" }),
  commentMeta: css({ color: "text-secondary" }),
  commentActions: css({ marginLeft: "auto" }),
  confirmDelete: hstack({ gap: "2", padding: "0", borderStyle: "none" }),
  commentBody: css({ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }),
};

const formatDate = (iso: string) =>
  Temporal.Instant.from(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

const CommentItem = ({ comment, actions }: { comment: Reply; actions?: ReactNode }) => (
  <li className={styles.comment}>
    <header className={styles.commentHeader}>
      <strong className={styles.author}>{comment.agent ?? comment.author}</strong>
      <span className={styles.commentMeta}>
        {[
          ...(comment.agent === undefined ? [] : [`for ${comment.author}`]),
          ...(comment.via_app === undefined ? [] : [`via ${inQuotes(comment.via_app)}`]),
          formatDate(comment.created_at),
        ].join(" · ")}
      </span>
      {actions !== undefined && <span className={styles.commentActions}>{actions}</span>}
    </header>
    <p className={styles.commentBody}>{comment.body}</p>
  </li>
);

const DeleteComment = ({ id, busy }: { id: TypeId<"cmt">; busy: boolean }) => {
  const { threads } = useComments();
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button
        type="button"
        className={button({ size: "smallIcon", variant: "ghost" })}
        aria-label="Delete"
        title="Delete"
        onClick={() => {
          setConfirming(true);
        }}
      >
        <Trash2 className={iconStyle} />
      </button>
    );
  }
  return (
    <fieldset aria-label="Delete this comment?" className={styles.confirmDelete}>
      <span>Delete?</span>
      <button
        type="button"
        className={button({ variant: "link" })}
        disabled={busy}
        onClick={() => {
          threads.write({
            kind: "delete",
            commentId: id,
            onWritten: () => {
              setConfirming(false);
            },
          });
        }}
      >
        Yes
      </button>
      <button
        type="button"
        className={button({ variant: "link" })}
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- keeps focus where the Delete button was
        autoFocus
        onClick={() => {
          setConfirming(false);
        }}
      >
        Cancel
      </button>
    </fieldset>
  );
};

const ThreadContent = ({
  thread,
  number,
  writing: { busy, error },
}: {
  thread: Thread;
  number: number;
  writing: ReturnType<typeof useWriteState>;
}) => {
  const { threads } = useComments();
  const replyText = useRef<HTMLTextAreaElement>(null);
  const unsent = useCommentsValue(unsentThreadIdAtom) === thread.id;
  const role = useCommentsValue(roleAtom);
  const mayComment = useCommentsValue(mayCommentAtom);
  const version =
    thread.version_id === useCommentsValue(viewedVersionIdAtom)
      ? ""
      : ` · version ${thread.version_number}`;
  const changed = useCommentsValue(markerStatusAtom).get(thread.id)?.approximate === true;
  const originalQuote =
    changed && thread.anchor?.kind !== "group" ? thread.anchor?.quote?.exact.trim() : undefined;
  const reply = () => {
    const body = replyText.current?.value.trim() ?? "";
    if (body === "") return;
    threads.write({
      kind: "reply",
      threadId: thread.id,
      body,
      onWritten: () => {
        if (replyText.current) replyText.current.value = "";
      },
    });
  };
  return (
    <>
      <h2 className={sharedStyles.popoverHeading}>
        {withChangedNote(`${number}. ${anchorTitle(thread.anchor)}${version}`, changed)}
      </h2>
      {originalQuote ? (
        <p className={styles.originalQuote}>{`Originally: “${originalQuote}”`}</p>
      ) : undefined}
      <ol className={sharedStyles.list}>
        {[thread, ...thread.replies].map((comment) => (
          <CommentItem
            key={comment.id}
            comment={comment}
            actions={
              mayComment && comment.mine && comment.agent === undefined ? (
                <DeleteComment id={comment.id} busy={busy} />
              ) : undefined
            }
          />
        ))}
      </ol>
      {mayComment && (
        <form key={thread.id}>
          <BodyField ref={replyText} label="Reply" placeholder="Reply" busy={busy} onSave={reply} />
          <ErrorMessage message={unsent ? notSentToAgent : error} />
          <div className={sharedStyles.actions}>
            {mayResolveThread(role, thread.mine) && (
              <button
                type="button"
                className={button()}
                disabled={busy}
                onClick={() => {
                  threads.write({
                    kind: "resolve",
                    threadId: thread.id,
                    resolved: isUnresolved(thread),
                  });
                }}
              >
                {isUnresolved(thread) ? "Resolve" : "Reopen"}
              </button>
            )}
            <button
              type="button"
              className={button({ variant: "primary" })}
              disabled={busy}
              onClick={reply}
            >
              Reply
            </button>
          </div>
        </form>
      )}
    </>
  );
};

export const ThreadPopover = () => {
  const { elements, threads, threadWrites } = useComments();
  const writing = useWriteState(threadWrites);
  const thread = useCommentsValue(currentThreadAtom);
  const numberOf = useCommentsValue(numberOfAtom);
  const fromMarker = useCommentsValue(openMarkerIdAtom) !== undefined;
  return (
    <dialog
      ref={elements.threadPopover}
      className={cx(
        sharedStyles.popover,
        fromMarker ? styles.belowOpenMarker : sharedStyles.aboveListButton,
      )}
      popover="auto"
      aria-label="Comment thread"
      onToggle={(event) => {
        if (event.newState === "closed") threads.closed();
      }}
    >
      {thread && <ThreadContent thread={thread} number={numberOf(thread)} writing={writing} />}
    </dialog>
  );
};
