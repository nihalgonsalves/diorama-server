import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import type { Thread } from "../../shared/comments.ts";

import { AtomCheckbox } from "./atom-checkbox.tsx";
import { useComments, useCommentsValue } from "./comments-context.ts";
import { listPopoverId } from "./elements.ts";
import {
  hoveredThreadIdAtom,
  listStatusAtom,
  markedThreadsAtom,
  markersShownAtom,
  markerStatusAtom,
  mayCommentAtom,
  numberOfAtom,
  pageFileAtom,
  shownThreadsAtom,
  showResolvedAtom,
  viewedVersionIdAtom,
} from "./state.ts";
import { numberBadge, sharedStyles } from "./styles.ts";
import { anchorTitle, deletedComment, isUnresolved, withChangedNote } from "./thread-text.ts";

const listFailed = "Comments couldn't be loaded.";

const styles = {
  listItem: css({
    display: "grid",
    gridTemplateColumns: "[auto 1fr]",
    columnGap: "2",
    rowGap: "0.5",
    width: "full",
    marginTop: "0",
    marginBottom: "1",
    padding: "2",
    borderStyle: "none",
    borderRadius: "md",
    background: "background-ghost",
    color: "inherit",
    font: "inherit",
    textAlign: "left",
    cursor: "pointer",
    _hover: { background: "background-secondary" },
    _focusVisible: { background: "background-secondary" },
  }),
  number: css({
    ...numberBadge,
    gridRow: "span 2",
    "&[data-resolved]": { background: "text-tertiary" },
  }),
  where: css({ truncate: true, color: "text-secondary", fontSize: "text-xs" }),
  preview: css({ truncate: true }),
  empty: css({ color: "text-secondary" }),
  tryAgain: css({ marginTop: "2" }),
  panelHeader: hstack({ gap: "2", justify: "space-between", marginBottom: "2" }),
  checkboxLabel: hstack({ gap: "1", fontSize: "text-xs" }),
  checkboxes: hstack({ gap: "3", flexWrap: "wrap" }),
  narrowOnly: css({ display: "none", _narrow: { display: "flex" } }),
};

const firstLine = (text: string) => text.split("\n", 1)[0] ?? "";

const ListItem = ({
  thread,
  number,
  isMarked,
}: {
  thread: Thread;
  number: number;
  isMarked: boolean;
}) => {
  const { store, elements, threads, pageSender } = useComments();
  const viewedVersionId = useCommentsValue(viewedVersionIdAtom);
  const pageFile = useCommentsValue(pageFileAtom);
  const onPage = thread.anchor === null || thread.anchor.page === pageFile;
  const status = useCommentsValue(markerStatusAtom).get(thread.id);
  const isMissing = isMarked && thread.anchor !== null && status === undefined;
  const parts = thread.anchor?.kind === "group" ? thread.anchor.parts.length : undefined;
  const notes = [
    thread.version_id === viewedVersionId ? undefined : `version ${thread.version_number}`,
    onPage ? undefined : thread.anchor?.page,
    isMissing ? "not found on this version" : undefined,
    onPage && status?.found !== undefined && parts !== undefined && status.found < parts
      ? `${status.found} of ${parts} found`
      : undefined,
  ].filter((note) => note !== undefined);
  const hover = (hovered: boolean) => {
    if (hovered) store.set(hoveredThreadIdAtom, thread.id);
    else if (store.get(hoveredThreadIdAtom) === thread.id) {
      store.set(hoveredThreadIdAtom, undefined);
    }
  };
  return (
    <li>
      <button
        type="button"
        className={styles.listItem}
        onClick={() => {
          elements.listPopover.current?.hidePopover();
          threads.open(thread.id);
          if (thread.anchor) {
            pageSender.notify({ method: "diorama/comments/reveal", params: { id: thread.id } });
          }
        }}
        onPointerEnter={() => {
          hover(true);
        }}
        onPointerLeave={() => {
          hover(false);
        }}
        onFocus={() => {
          hover(true);
        }}
        onBlur={() => {
          hover(false);
        }}
      >
        <span className={styles.number} data-resolved={isUnresolved(thread) ? undefined : ""}>
          {number}
        </span>
        <span className={styles.where}>
          {withChangedNote(
            [anchorTitle(thread.anchor), ...notes].join(" · "),
            onPage && status?.approximate,
          )}
        </span>
        <span className={styles.preview}>
          {thread.deleted ? deletedComment : firstLine(thread.body)}
        </span>
      </button>
    </li>
  );
};

export const ListPopover = () => {
  const { store, elements, composer, pageSender, refresh } = useComments();
  const status = useCommentsValue(listStatusAtom);
  const shown = useCommentsValue(shownThreadsAtom);
  const numberOf = useCommentsValue(numberOfAtom);
  const markedThreads = useCommentsValue(markedThreadsAtom);
  return (
    <dialog
      ref={elements.listPopover}
      id={listPopoverId}
      className={cx(sharedStyles.popover, sharedStyles.aboveListButton)}
      popover="auto"
      aria-label="All comments"
      onToggle={(event) => {
        if (event.newState === "closed") store.set(hoveredThreadIdAtom, undefined);
      }}
    >
      <div className={styles.panelHeader}>
        <div className={styles.checkboxes}>
          <AtomCheckbox
            value={showResolvedAtom}
            label="Show resolved"
            className={styles.checkboxLabel}
          />
          <AtomCheckbox
            value={markersShownAtom}
            label="Show markers"
            className={cx(styles.checkboxLabel, styles.narrowOnly)}
          />
        </div>
        {useCommentsValue(mayCommentAtom) && (
          <button
            type="button"
            className={button({ variant: "link" })}
            onClick={() => {
              elements.listPopover.current?.hidePopover();
              pageSender.setPicking(false);
              composer.open(undefined);
            }}
          >
            Comment on the page
          </button>
        )}
      </div>
      {(status === "loading" || status === "retrying") && (
        <p className={styles.empty}>Loading comments…</p>
      )}
      {status === "failed" && (
        <p role="alert" className={styles.empty}>
          {listFailed}
        </p>
      )}
      {(status === "failed" || status === "retrying") && (
        <button
          type="button"
          className={cx(button(), styles.tryAgain)}
          onClick={() => {
            refresh().catch(console.error);
          }}
        >
          Try again
        </button>
      )}
      {status === "loaded" && shown.length === 0 && (
        <p className={styles.empty}>No comments yet.</p>
      )}
      {shown.length > 0 && (
        <ol className={sharedStyles.list}>
          {shown.map((thread) => (
            <ListItem
              key={thread.id}
              thread={thread}
              number={numberOf(thread)}
              isMarked={markedThreads.includes(thread)}
            />
          ))}
        </ol>
      )}
    </dialog>
  );
};
