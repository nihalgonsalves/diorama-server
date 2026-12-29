import type { Rect } from "@diorama-server/protocol/runtime";
import type { CSSProperties } from "react";

import { css, cx } from "#styled-system/css";

import { useComments, useCommentsValue } from "./comments-context.ts";
import {
  markedThreadsAtom,
  markerPositionsAtom,
  markersShownAtom,
  markerToFocusAtom,
  numberOfAtom,
  openMarkerIdAtom,
  targetRectAtom,
} from "./state.ts";
import { numberBadge } from "./styles.ts";
import { withChangedNote } from "./thread-text.ts";

const styles = {
  markers: css({ position: "absolute", inset: "0", overflow: "clip", pointerEvents: "none" }),
  markersHidden: css({ visibility: "hidden" }),
  marker: css({
    ...numberBadge,
    position: "absolute",
    padding: "0",
    borderWidth: "thick",
    borderStyle: "solid",
    borderColor: "background-primary",
    borderBottomLeftRadius: "xs",
    boxShadow: "sm",
    translate: "[-50% -100%]",
    pointerEvents: "auto",
    cursor: "pointer",
  }),
  approximateMarker: css({
    borderStyle: "dashed",
    borderColor: "background-brand",
    background: "background-primary",
    color: "text-primary",
  }),
  target: css({ position: "absolute", anchorName: "--comments-target", pointerEvents: "none" }),
  /** Limits the height for tall targets, to keep the popover near the marker. */
  openMarkerAnchor: css({
    position: "absolute",
    boxSizing: "content-box",
    maxHeight: "[12rem]",
    marginTop: "-6",
    paddingTop: "6",
    anchorName: "--comments-open-marker",
    pointerEvents: "none",
  }),
};

// Rects arrive only from the page, after hydration: the policy refuses style attributes in served
// HTML.
const placedAt = (rect: Rect): CSSProperties => ({ left: `${rect.x}px`, top: `${rect.y}px` });
const covering = (rect: Rect): CSSProperties => ({
  ...placedAt(rect),
  width: `${rect.width}px`,
  height: `${rect.height}px`,
});

export const commentsStageStyle = css({ position: "relative" });

/** Must render inside an element with `commentsStageStyle`. */
export const CommentMarkers = () => {
  const { store, threads } = useComments();
  const markersShown = useCommentsValue(markersShownAtom);
  const target = useCommentsValue(targetRectAtom);
  const markedThreads = useCommentsValue(markedThreadsAtom);
  const numberOf = useCommentsValue(numberOfAtom);
  const positions = useCommentsValue(markerPositionsAtom);
  const openMarkerId = useCommentsValue(openMarkerIdAtom);
  const openMarker = openMarkerId === undefined ? undefined : positions.get(openMarkerId);
  const toFocus = useCommentsValue(markerToFocusAtom);
  const focusMarker = (marker: HTMLButtonElement | null) => {
    if (!marker) return;
    marker.focus();
    store.set(markerToFocusAtom, undefined);
  };
  return (
    <div className={cx(styles.markers, !markersShown && styles.markersHidden)}>
      <div
        className={styles.target}
        hidden={target === null}
        style={target === null ? undefined : covering(target)}
      />
      {openMarker && (
        <div
          className={styles.openMarkerAnchor}
          style={covering(openMarker.wholeRect ?? openMarker.rect)}
        />
      )}
      {markedThreads.map((thread) => {
        const number = numberOf(thread);
        const position = positions.get(thread.id);
        const rect = position?.rect;
        const label = withChangedNote(thread.anchor?.label ?? "", position?.approximate);
        return (
          <button
            key={thread.id}
            ref={thread.id === toFocus && rect ? focusMarker : undefined}
            type="button"
            className={cx(styles.marker, position?.approximate && styles.approximateMarker)}
            title={label}
            aria-label={`Comment ${number}: ${label}`}
            hidden={rect === undefined}
            style={rect && placedAt(rect)}
            onClick={() => {
              threads.open(thread.id);
            }}
          >
            {number}
          </button>
        );
      })}
    </div>
  );
};
