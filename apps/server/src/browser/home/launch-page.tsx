"use client";

import { Check } from "lucide-react";

import { css, cva, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import rocket from "../../assets/launch/rocket.svg?inline";

import { CursorAim } from "./cursor-aim.tsx";
import { useDemo } from "./demo-context.tsx";
import type { TaskId } from "./demo-state.ts";
import { paperFocus } from "./paper-focus.ts";
import { raising } from "./turning.ts";

const tasks: { id: TaskId; name: string }[] = [
  { id: "beta", name: "Finish beta testing" },
  { id: "notes", name: "Write release notes" },
  { id: "store", name: "Submit to the store" },
  { id: "announce", name: "Tell everyone" },
];

const styles = {
  page: css({
    position: "relative",
    height: "full",
    paddingBlockStart: "3",
    transformStyle: "preserve-3d",
  }),
  count: css({
    paddingInline: "4",
    fontSize: "heading-xl",
    lineHeight: "heading-xl",
    fontWeight: "bold",
    animation: "[rise 0.35s ease-out]",
    _motionReduce: { animation: "[none]" },
  }),
  subtitle: css({ paddingInline: "4", marginBottom: "2", fontSize: "text-xs" }),
  task: hstack({
    position: "relative",
    gap: "2",
    width: "[13.5rem]",
    height: "8",
    paddingInline: "4",
    paddingBlock: "0",
    borderStyle: "none",
    background: "background-ghost",
    color: "paper",
    font: "inherit",
    fontSize: "text-sm",
    whiteSpace: "nowrap",
    cursor: "pointer",
    _hover: { textDecoration: "underline" },
    _pressed: { textDecoration: "line-through" },
    _focusVisible: paperFocus,
  }),
  box: cva({
    base: {
      display: "grid",
      flexShrink: "0",
      placeItems: "center",
      width: "4",
      height: "4",
      borderWidth: "thick",
      borderStyle: "solid",
      borderColor: "paper",
      borderRadius: "xs",
      color: "paper-ink",
    },
    variants: { isDone: { true: { background: "paper" }, false: {} } },
  }),
  check: css({ width: "3", height: "3", strokeWidth: "[4]" }),
  rocketLift: cva({
    base: {
      position: "absolute",
      right: "6",
      bottom: "6",
      width: "[4rem]",
      pointerEvents: "none",
    },
    variants: {
      isRaised: {
        true: { transform: "[translateZ(2rem)]" },
        false: { transform: "[translateZ(2px)]" },
      },
    },
  }),
  rocket: cva({
    base: {
      display: "block",
      width: "full",
      filter: "[drop-shadow(0.5rem 0.5rem 0.25rem {colors.paper-shade-deep})]",
      transitionProperty: "[transform, opacity]",
      transitionDuration: "[0.9s]",
      transitionTimingFunction: "[cubic-bezier(0.5, 0, 0.2, 1)]",
      _motionReduce: { transitionDuration: "[0s]" },
    },
    variants: {
      doneCount: {
        0: { transform: "[translateY(1rem)]" },
        1: { transform: "[translateY(0)]" },
        2: { transform: "[translateY(-1rem)]" },
        3: { transform: "[translateY(-2rem)]" },
        4: {
          transform: "[translateY(-18rem)]",
          opacity: "0",
          transitionDuration: "[1.8s]",
        },
      },
    },
  }),
};

const countVariants = [0, 1, 2, 3, 4] as const;

export const LaunchPage = () => {
  const {
    state: { doneTasks, view },
    dispatch,
  } = useDemo();
  const isRaised = view === "box";
  const isReady = doneTasks.size === tasks.length;
  return (
    <div className={styles.page}>
      <div className={cx(styles.rocketLift({ isRaised }), raising({ isRaised }))}>
        <img
          src={rocket}
          alt=""
          className={styles.rocket({ doneCount: countVariants.find((n) => n === doneTasks.size) })}
        />
      </div>
      <div key={doneTasks.size} className={styles.count}>
        {isReady ? "All done" : `${doneTasks.size} of 4`}
      </div>
      <div className={styles.subtitle}>{isReady ? "ready to launch" : "tasks done"}</div>
      {tasks.map(({ id, name }) => {
        const isDone = doneTasks.has(id);
        return (
          <button
            key={id}
            type="button"
            className={styles.task}
            aria-pressed={isDone}
            onClick={() => {
              dispatch({ type: "toggle-task", task: id });
            }}
          >
            <span className={styles.box({ isDone })}>
              {isDone && <Check className={styles.check} aria-hidden="true" />}
            </span>
            {name}
            <CursorAim target={`task-${id}`} at="corner" />
          </button>
        );
      })}
    </div>
  );
};
