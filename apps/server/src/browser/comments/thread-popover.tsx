import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import { mayResolveThread } from "@diorama-server/core/auth/diorama-actions";
import { inQuotes } from "@diorama-server/core/auth/display-names";
import type { TypeId } from "@diorama-server/core/type-ids";
import { Bot, Check, Ellipsis, RotateCcw, Trash2 } from "lucide-react";
import { type ReactNode, useRef } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import type { Reply, Thread } from "../../shared/comments.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { focusRing } from "../../shared/focus-ring.ts";
import { iconStyle } from "../../shared/icon.ts";
import { locale } from "../../shared/locale.ts";
import { menuStyles } from "../../shared/menu.ts";
import { surfaceStyle } from "../../shared/popover.ts";
import { timeAgo } from "../../shared/time-ago.ts";
import { PendingButton } from "../pending-button.tsx";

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
import { anchorTitle, deletedComment, isUnresolved, withChangedNote } from "./thread-text.ts";
import { type ThreadWrite, useWriteState } from "./writes.ts";

const notSentToAgent = "Your comment was saved, but it couldn't be sent to the agent.";

/** The thread popover clips nested popups that aren't fixed. */
const inThreadPopover = { positionMethod: "fixed", sideOffset: 4 } as const;

const styles = {
  heading: css({ display: "flex" }),
  headingText: css({ truncate: true }),
  resolved: css({ flexShrink: "0", whiteSpace: "pre" }),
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
  commentHeader: hstack({ gap: "2", minHeight: "6", marginBottom: "0.5", fontSize: "text-xs" }),
  author: css({ truncate: true, fontWeight: "semibold" }),
  agent: hstack({
    gap: "1",
    minWidth: "0",
    paddingInline: "1",
    borderRadius: "sm",
    background: "background-secondary",
    color: "text-secondary",
  }),
  agentIcon: css({ flexShrink: "0", width: "3", height: "3" }),
  srOnly: css({ srOnly: true }),
  agentName: css({ truncate: true }),
  time: css({
    flexShrink: "0",
    padding: "0",
    borderStyle: "none",
    background: "background-ghost",
    color: "text-secondary",
    font: "inherit",
    cursor: "pointer",
    _hover: { textDecoration: "underline" },
    _focusVisible: focusRing,
  }),
  details: cx(
    surfaceStyle,
    css({
      maxWidth: "[18rem]",
      paddingBlock: "1",
      paddingInline: "2",
      outline: "none",
      fontSize: "text-xs",
      lineHeight: "text-xs",
      overflowWrap: "anywhere",
      "& p": { marginBlock: "0.5" },
    }),
  ),
  commentActions: hstack({ gap: "1", flexShrink: "0", marginLeft: "auto" }),
  deleted: css({ color: "text-secondary", fontStyle: "italic" }),
  danger: css({ color: "text-danger" }),
  commentBody: css({ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }),
};

const formatDate = (iso: string) =>
  Temporal.Instant.from(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

const CommentDetails = ({ comment }: { comment: Reply }) => {
  const { elements } = useComments();
  return (
    <Popover.Root>
      <Popover.Trigger openOnHover className={styles.time}>
        <time dateTime={comment.created_at}>
          {timeAgo(comment.created_at, Temporal.Now.instant())}
        </time>
      </Popover.Trigger>
      <Popover.Portal container={elements.threadPopover}>
        <Popover.Positioner {...inThreadPopover} align="start">
          <Popover.Popup className={styles.details} aria-label="Comment details">
            <p>{comment.author}</p>
            {comment.agent !== undefined && <p>Written by the agent {inQuotes(comment.agent)}</p>}
            {comment.via_app !== undefined && <p>Added via {inQuotes(comment.via_app)}</p>}
            <p>{formatDate(comment.created_at)}</p>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
};

const CommentMenu = ({
  id,
  deleteLabel,
  pending,
  busy,
}: {
  id: TypeId<"cmt">;
  deleteLabel: string;
  pending: boolean;
  busy: boolean;
}) => {
  const { elements, threads } = useComments();
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className={menuStyles.trigger}
        disabled={busy}
        render={
          <PendingButton
            size="smallIcon"
            variant="ghost"
            pending={pending}
            aria-label="Comment actions"
            title="Comment actions"
          />
        }
      >
        <Ellipsis className={iconStyle} />
      </Menu.Trigger>
      <Menu.Portal container={elements.threadPopover}>
        <Menu.Positioner {...inThreadPopover} align="end">
          <Menu.Popup className={menuStyles.popup}>
            <Menu.Item
              className={cx(menuStyles.item, styles.danger)}
              onClick={() => {
                threads.write({ kind: "delete", commentId: id });
              }}
            >
              <Trash2 className={iconStyle} />
              {deleteLabel}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
};

const CommentItem = ({ comment, actions }: { comment: Reply; actions: ReactNode }) => (
  <li className={styles.comment}>
    <header className={styles.commentHeader}>
      {comment.deleted ? (
        <span className={styles.deleted}>{deletedComment}</span>
      ) : (
        <>
          <strong className={styles.author}>{comment.author}</strong>
          {comment.agent !== undefined && (
            <span className={styles.agent}>
              <Bot className={styles.agentIcon} />
              <span className={styles.srOnly}>Agent:</span>
              <span className={styles.agentName}>{comment.agent}</span>
            </span>
          )}
          <CommentDetails comment={comment} />
        </>
      )}
      <span className={styles.commentActions}>{actions}</span>
    </header>
    {!comment.deleted && <p className={styles.commentBody}>{comment.body}</p>}
  </li>
);

const ThreadContent = ({
  thread,
  number,
  writing: { busy, pendingWrite, error },
}: {
  thread: Thread;
  number: number;
  writing: ReturnType<typeof useWriteState<ThreadWrite>>;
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
      onSent: () => {
        if (replyText.current) replyText.current.value = "";
      },
    });
  };
  const isOwnPending = (kind: "reply" | "resolve") =>
    pendingWrite?.kind === kind && pendingWrite.threadId === thread.id;
  const unresolved = isUnresolved(thread);
  const repliedByOthers = thread.replies.some((comment) => !comment.mine);
  const resolveLabel = unresolved ? "Resolve" : "Reopen";
  const ResolveIcon = unresolved ? Check : RotateCcw;
  return (
    <>
      <h2 className={cx(sharedStyles.popoverHeading, styles.heading)}>
        <span className={styles.headingText}>
          {withChangedNote(`${number}. ${anchorTitle(thread.anchor)}${version}`, changed)}
        </span>
        {!unresolved && <span className={styles.resolved}> · Resolved</span>}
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
              <>
                {comment === thread && mayComment && mayResolveThread(role, thread.mine) && (
                  <PendingButton
                    size="smallIcon"
                    variant="ghost"
                    aria-label={resolveLabel}
                    title={resolveLabel}
                    pending={isOwnPending("resolve")}
                    disabled={busy}
                    onClick={() => {
                      threads.write({
                        kind: "resolve",
                        threadId: thread.id,
                        resolved: unresolved,
                      });
                    }}
                  >
                    <ResolveIcon className={iconStyle} />
                  </PendingButton>
                )}
                {mayComment && comment.mine && comment.agent === undefined && (
                  <CommentMenu
                    id={comment.id}
                    deleteLabel={
                      comment === thread && !repliedByOthers ? "Delete thread" : "Delete"
                    }
                    pending={
                      pendingWrite?.kind === "delete" && pendingWrite.commentId === comment.id
                    }
                    busy={busy}
                  />
                )}
              </>
            }
          />
        ))}
      </ol>
      {mayComment && (
        <form key={thread.id}>
          <BodyField ref={replyText} label="Reply" placeholder="Reply" busy={busy} onSave={reply} />
          <ErrorMessage message={unsent ? notSentToAgent : error} />
          <div className={sharedStyles.actions}>
            <PendingButton
              variant="primary"
              pending={isOwnPending("reply")}
              disabled={busy}
              onClick={reply}
            >
              Reply
            </PendingButton>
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
