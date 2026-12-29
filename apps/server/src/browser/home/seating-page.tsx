"use client";

import { css, cva, cx } from "#styled-system/css";

import { CursorAim } from "./cursor-aim.tsx";
import { useDemo } from "./demo-context.tsx";
import { deskIds, names } from "./demo-state.ts";
import { paperFocus } from "./paper-focus.ts";
import { personFill, personShape } from "./person-colors.ts";
import { RaisedEdges } from "./raised-edges.tsx";
import { raising } from "./turning.ts";

const styles = {
  floor: css({
    display: "grid",
    gridTemplateColumns: "[repeat(3, minmax(0, 1fr))]",
    alignContent: "space-evenly",
    gap: "4",
    height: "full",
    paddingInline: "4",
    paddingBlockStart: "4",
    transformStyle: "preserve-3d",
  }),
  place: css({ position: "relative", transformStyle: "preserve-3d" }),
  // Squashed as a whole, so that its sides never sink through the floor.
  block: cva({
    base: { transformStyle: "preserve-3d" },
    variants: {
      isRaised: {
        true: { transform: "[scaleZ(1)]" },
        false: { transform: "[scaleZ(0.05)]" },
      },
    },
  }),
  desk: css({
    position: "relative",
    width: "full",
    height: "[4.25rem]",
    transformStyle: "preserve-3d",
    transform: "[translateZ(1.25rem)]",
    padding: "0",
    borderWidth: "thick",
    borderStyle: "solid",
    borderColor: "paper-ink",
    font: "inherit",
    fontSize: "text-sm",
    fontWeight: "medium",
    cursor: "pointer",
    _focusVisible: paperFocus,
  }),
  chair: css({
    position: "absolute",
    insetInline: "[30%]",
    bottom: "[calc(100% + 0.25rem)]",
    height: "3",
    borderRadius: "full",
    background: "paper-ink",
  }),
  person: css({
    position: "absolute",
    left: "[calc(50% - 1.25rem)]",
    // Clear of the desk's back, or the two would share a plane.
    bottom: "[calc(100% + 0.5rem)]",
    width: "[2.5rem]",
    height: "[3.5rem]",
    transformOrigin: "[50% 100%]",
    transform: "[translateZ(1rem) rotateX(-90deg)]",
    pointerEvents: "none",
  }),
  figure: cva({
    base: {
      display: "block",
      width: "full",
      height: "full",
      overflow: "visible",
      stroke: "paper-ink",
      strokeWidth: "[2]",
      transformOrigin: "[50% 100%]",
      animation: "[standUp 0.5s]",
      _motionReduce: { animation: "[none]" },
    },
    variants: {
      isStanding: {
        true: { transform: "[scaleY(1)]" },
        false: { transform: "[scaleY(0)]" },
      },
    },
  }),
  freeDesk: css({ background: "paper", color: "paper-ink", _hover: { background: "paper-hover" } }),
};

export const SeatingPage = () => {
  const { state, dispatch } = useDemo();
  const isRaised = state.view === "box";
  return (
    <div className={styles.floor}>
      {deskIds.map((desk) => {
        const occupant = state.desks[desk];
        return (
          <div key={desk} className={styles.place}>
            <span className={styles.chair} aria-hidden="true" />
            {occupant !== undefined && (
              <span className={styles.person} aria-hidden="true">
                <svg
                  viewBox="0 0 32 45"
                  className={cx(
                    styles.figure({ isStanding: isRaised }),
                    raising({ isRaised }),
                    personShape(occupant),
                  )}
                >
                  <path d="M3 44V33a13 13 0 0 1 26 0v11z" />
                  <circle cx="16" cy="12" r="9" />
                </svg>
              </span>
            )}
            <div className={cx(styles.block({ isRaised }), raising({ isRaised }))}>
              <button
                type="button"
                className={cx(
                  styles.desk,
                  occupant === undefined ? styles.freeDesk : personFill(occupant),
                )}
                aria-pressed={occupant === "you"}
                onClick={() => {
                  dispatch({ type: "sit", desk });
                }}
              >
                <RaisedEdges sides={["top", "left", "bottom", "right"]} depth="desk" isRaised />
                {occupant === undefined ? `Desk ${desk}` : names[occupant]}
                <CursorAim target={`desk-${desk}`} at="corner" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
