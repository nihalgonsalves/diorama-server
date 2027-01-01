"use client";

import { Maximize2, Minimize2, MousePointer2, Pause, Play, SquareCheck } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { css, cva, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { focusRing } from "../../shared/focus-ring.ts";
import { iconStyle } from "../../shared/icon.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";

import { AppFrame } from "./app-frame.tsx";
import { CursorAim } from "./cursor-aim.tsx";
import { useDemo } from "./demo-context.tsx";
import {
  type CommentPhase,
  commentText,
  type DemoState,
  type PageId,
  type Target,
  type View,
  type Visitor,
} from "./demo-state.ts";
import { LaunchPage } from "./launch-page.tsx";
import { OffsitePage } from "./offsite-page.tsx";
import { paperFocus } from "./paper-focus.ts";
import { personFill, personShape } from "./person-colors.ts";
import { RaisedEdges, type Side } from "./raised-edges.tsx";
import { RevealedText } from "./revealed-text.tsx";
import { SeatingPage } from "./seating-page.tsx";
import { fading, loweringTime, shading, turning } from "./turning.ts";

const boxCentre = {
  transformOrigin: "[10rem 7.75rem 10rem]",
  transformStyle: "preserve-3d",
} as const;

const control = {
  borderStyle: "none",
  borderRadius: "full",
  background: "background-ghost",
  font: "inherit",
  fontWeight: "medium",
  cursor: "pointer",
  _focusVisible: { ...focusRing, outlineColor: "on-stage" },
  _disabled: { cursor: "not-allowed" },
} as const;

const sliding = {
  transitionDuration: "[0.4s]",
  transitionTimingFunction: "[cubic-bezier(0.6, 0, 0.2, 1)]",
  _motionReduce: { transitionDuration: "[0s]" },
} as const;

const styles = {
  caption: css({
    fontWeight: "medium",
    color: "on-stage-secondary",
    fontSize: "text-md",
    lineHeight: "text-md",
    marginBottom: "4",
    textWrap: "balance",
    _narrow: { marginBottom: "3" },
  }),
  stage: css({
    // `tan(atan2())` divides lengths.
    "--fit": "clamp(0.6, tan(atan2(100dvh - 25rem, 33rem)), 1)",
    "--facing-scale": "min(1.5, 1.82 * var(--fit), tan(atan2(100vw - 3rem, 35rem)))",
    // Otherwise its own plane takes clicks meant for pages that turn behind it.
    pointerEvents: "none",
    position: "relative",
    height: "[calc(33rem * var(--fit))]",
    perspective: "[calc(85rem * var(--fit))]",
    backgroundImage: "[radial-gradient(closest-side, {colors.stage-light}, transparent)]",
    textAlign: "start",
    _narrow: {
      "--fit": "min(0.66, tan(atan2(100vw, 38rem)))",
      "--facing-scale": "min(0.96, 1.6 * var(--fit))",
      height: "[28rem]",
      marginTop: "-4",
      marginInline: "[-1rem]",
    },
  }),
  tilt: css({
    ...boxCentre,
    // While the box turns, Chrome draws it at its layout size in 1x pixels, and then enlarges that.
    "--sharpness": "3",
    "--shrink": "calc(var(--fit) / var(--sharpness))",
    "--centre-y": "calc(15.25rem * var(--fit))",
    zoom: "var(--sharpness)",
    position: "absolute",
    left: "[calc(50% - 10rem)]",
    top: "[calc(var(--centre-y) / var(--sharpness) - 7.75rem)]",
    scale: "[var(--shrink) var(--shrink) var(--shrink)]",
    // The scale's origin is in front of the page, so it would bring a smaller box closer.
    translate: "[0 0 calc(10rem * (var(--shrink) - 1))]",
    width: "[20rem]",
    height: "[15.5rem]",
    transitionProperty: "[transform]",
    transitionDuration: "[0.4s]",
    transitionTimingFunction: "[ease-out]",
    _narrow: { "--centre-y": "14.25rem" },
  }),
  box: cva({
    base: {
      ...boxCentre,
      ...turning,
      position: "absolute",
      inset: "0",
      "--zoom": "calc(var(--facing-scale) / var(--fit))",
      transform:
        "[scale(var(--zoom)) translate3d(var(--x), var(--y), 0) rotateX(var(--pitch)) rotateY(var(--yaw))]",
    },
    variants: {
      view: {
        box: {
          "--zoom": "1",
          "--x": "0rem",
          "--y": "0rem",
          "--pitch": "-25deg",
          "--yaw": "-45deg",
          _narrow: { "--y": "3.2rem" },
        },
        // Beside each page is its chat, so that both together are centred.
        offsite: {
          "--x": "7.5rem",
          "--y": "2.2rem",
          "--pitch": "0deg",
          "--yaw": "-90deg",
          _narrow: { "--x": "0rem", "--y": "3.25rem" },
        },
        launch: {
          "--x": "-7.5rem",
          "--y": "2.2rem",
          "--pitch": "0deg",
          "--yaw": "0deg",
          _narrow: { "--x": "0rem", "--y": "3.25rem" },
        },
        // Smaller, because this page is taller than the others.
        seating: {
          "--zoom": "calc(0.8 * var(--facing-scale) / var(--fit))",
          "--x": "7.5rem",
          "--y": "2.35rem",
          "--pitch": "-90deg",
          "--yaw": "0deg",
          _narrow: {
            "--zoom": "calc(0.86 * var(--facing-scale) / var(--fit))",
            "--x": "0rem",
            "--y": "3.25rem",
          },
        },
      },
    },
  }),
  page: cva({
    base: {
      position: "absolute",
      display: "flex",
      flexDirection: "column",
      width: "[20rem]",
      pointerEvents: "auto",
      transformStyle: "preserve-3d",
      borderWidth: "thick",
      borderStyle: "solid",
      borderColor: "paper-ink",
    },
    variants: {
      page: {
        offsite: {
          left: "[-20rem]",
          height: "[15.5rem]",
          background: "paper",
          color: "paper-ink",
          transformOrigin: "[100% 50%]",
          transform: "[rotateY(90deg)]",
        },
        launch: { height: "[15.5rem]", background: "paper-purple", color: "paper" },
        seating: {
          top: "[15.5rem]",
          height: "[20rem]",
          background: "paper-hover",
          // In its background, because Firefox repeats an overlay wherever a desk cuts through it.
          backgroundImage:
            "[linear-gradient(to right, {colors.paper-shade}, transparent 25%), linear-gradient(to bottom, {colors.paper-shade}, transparent 25%)]",
          color: "paper-ink",
          transformOrigin: "[50% 0]",
          transform: "[rotateX(90deg)]",
        },
      },
      isOpen: { true: {}, false: {} },
    },
    compoundVariants: [
      {
        page: ["offsite", "seating"],
        isOpen: true,
        css: { borderBottomRightRadius: "lg", _narrow: { borderBottomRightRadius: "[0]" } },
      },
      {
        page: "launch",
        isOpen: true,
        css: { borderBottomLeftRadius: "lg", _narrow: { borderBottomLeftRadius: "[0]" } },
      },
    ],
  }),
  bar: hstack({
    gap: "1",
    flexShrink: "0",
    width: "full",
    height: "6",
    paddingInline: "2",
    paddingBlock: "0",
    borderStyle: "none",
    borderBottomWidth: "thick",
    borderBottomStyle: "solid",
    borderBottomColor: "paper-ink",
    background: "paper",
    color: "paper-ink",
    font: "inherit",
    fontSize: "text-xs",
    fontWeight: "medium",
    cursor: "pointer",
    _hover: { background: "paper-hover" },
    _focusVisible: paperFocus,
  }),
  dot: css({
    width: "[0.375rem]",
    height: "[0.375rem]",
    borderRadius: "full",
    background: "paper-ink",
  }),
  barTitle: css({ marginInlineStart: "1" }),
  barIcon: css({ width: "3", height: "3", marginInlineStart: "auto" }),
  content: css({ flexGrow: "1", minHeight: "0", transformStyle: "preserve-3d" }),
  shade: cva({
    base: {
      position: "absolute",
      inset: "0",
      pointerEvents: "none",
      transform: "[translateZ(1px)]",
    },
    variants: {
      page: {
        offsite: {
          backgroundImage:
            "[linear-gradient(to left, {colors.paper-shade-deep}, transparent 30%), linear-gradient(to top, {colors.paper-shade}, transparent 25%)]",
        },
        launch: {
          backgroundImage:
            "[linear-gradient(to right, {colors.paper-shade-deep}, transparent 30%)]",
        },
      },
    },
  }),
  groundShadow: css({
    position: "absolute",
    left: "[calc(50% - 23rem * var(--fit))]",
    top: "[calc(18.5rem * var(--fit))]",
    width: "[calc(46rem * var(--fit))]",
    height: "[calc(15.5rem * var(--fit))]",
    backgroundImage:
      "[radial-gradient(closest-side, {colors.stage-shadow}, color-mix(in srgb, {colors.stage-shadow} 45%, transparent) 55%, transparent)]",
    _narrow: { left: "[0]", top: "[13.5rem]", width: "full", height: "[14rem]" },
  }),
  cursor: css({
    position: "absolute",
    left: "0",
    top: "0",
    zIndex: "3",
    width: "6",
    height: "6",
    pointerEvents: "none",
    color: "paper-ink",
    transform: "[translate(var(--cursor-x, 40rem), var(--cursor-y, 30rem))]",
    transitionProperty: "[transform, opacity]",
    transitionDuration: "[0.95s]",
    transitionTimingFunction: "[cubic-bezier(0.45, 0.05, 0.25, 1)]",
    opacity: "0",
    "&[data-shown]": { opacity: "1" },
    _motionReduce: { transitionDuration: "[0s]" },
  }),
  besideJoCursor: css({ marginInlineStart: "[-1.75rem]" }),
  comment: css({
    position: "absolute",
    left: "[min(50% + 0.6rem + 17.5rem * var(--facing-scale), 50% + 50vw - 15.5rem)]",
    top: "[calc(15.25rem * var(--fit) - 4rem * var(--facing-scale))]",
    width: "[15rem]",
    padding: "3",
    borderWidth: "thick",
    borderStyle: "solid",
    borderColor: "paper-ink",
    borderRadius: "lg",
    borderTopLeftRadius: "[0]",
    background: "paper",
    color: "paper-ink",
    opacity: "0",
    visibility: "hidden",
    transitionProperty: "[opacity, visibility]",
    transitionDuration: "[0.25s]",
    _motionReduce: { transitionDuration: "[0s]" },
    "&[data-shown]": { opacity: "1", visibility: "visible" },
    _narrow: {
      left: "[calc(50% - 9rem)]",
      top: "[19.5rem]",
      width: "[18rem]",
    },
  }),
  commentAuthor: hstack({ gap: "2", fontSize: "text-xs", fontWeight: "medium" }),
  initial: css({
    display: "grid",
    placeItems: "center",
    width: "6",
    height: "6",
    borderRadius: "full",
    borderBottomLeftRadius: "[0]",
    fontWeight: "bold",
  }),
  commentText: css({ minHeight: "6", marginBlock: "2" }),
  commentActions: hstack({
    justify: "space-between",
    minHeight: "8",
    fontSize: "text-xs",
    whiteSpace: "nowrap",
  }),
  sendToAgent: hstack({ gap: "1" }),
  submit: css({
    position: "relative",
    paddingInline: "3",
    paddingBlock: "1",
    borderRadius: "md",
    background: "paper-purple",
    color: "paper",
    fontWeight: "medium",
  }),
  screenReaderOnly: css({ srOnly: true }),
  controls: hstack({ justify: "center", gap: "2", marginTop: "6", _narrow: { marginTop: "3" } }),
  switch: cva({
    base: {
      display: "grid",
      gridTemplateColumns: "[repeat(4, minmax(0, 1fr))]",
      position: "relative",
      padding: "0.5",
      borderWidth: "regular",
      borderStyle: "solid",
      borderColor: "stage-wire",
      borderRadius: "full",
      _before: {
        content: "''",
        position: "absolute",
        inset: "0",
        gridArea: "[1 / 1 / 2 / 2]",
        borderRadius: "full",
        background: "on-stage",
        transitionProperty: "[transform]",
        ...sliding,
      },
    },
    variants: {
      view: {
        box: {},
        offsite: { _before: { transform: "[translateX(100%)]" } },
        launch: { _before: { transform: "[translateX(200%)]" } },
        seating: { _before: { transform: "[translateX(300%)]" } },
      },
    },
  }),
  view: css({
    ...control,
    position: "relative",
    paddingInline: "[clamp(0.25rem, 4vw - 0.6rem, 0.75rem)]",
    paddingBlock: "1",
    transitionProperty: "[color]",
    ...sliding,
    color: "on-stage-secondary",
    "@media (width < 24rem)": { fontSize: "text-xs" },
    _hover: { color: "on-stage" },
    _pressed: {
      color: "stage",
      _hover: { color: "stage" },
      // Forced colours replace the highlight behind it.
      _highContrast: {
        forcedColorAdjust: "none",
        background: "[Highlight]",
        color: "[HighlightText]",
        _hover: { color: "[HighlightText]" },
      },
    },
  }),
  playback: css({
    ...control,
    display: "grid",
    placeItems: "center",
    flexShrink: "0",
    width: "[2.25rem]",
    height: "[2.25rem]",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "stage-wire",
    color: "on-stage",
    _hover: { background: "stage-light" },
  }),
};

const pages: { id: PageId; title: string; content: ReactNode; edges: Side[] }[] = [
  {
    id: "offsite",
    title: "Offsite",
    content: <OffsitePage />,
    edges: ["top", "left"],
  },
  { id: "launch", title: "Launch", content: <LaunchPage />, edges: ["top", "right"] },
  { id: "seating", title: "Desks", content: <SeatingPage />, edges: ["bottom", "right"] },
];

const views: { id: View; name: string }[] = [
  { id: "box", name: "Overview" },
  ...pages.map(({ id, title }) => ({ id, name: title })),
];

const isInView = (page: PageId, view: View) => view === "box" || view === page;

const people = ["maya", "jo"] as const satisfies Visitor[];

const Cursor = ({ person, target }: { person: Visitor; target: Target | undefined }) => {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const cursor = ref.current;
    const stage = cursor?.parentElement;
    const element = stage?.querySelector(`[data-demo-target="${target}"]`);
    if (!cursor || !stage || !element) return;
    const from = stage.getBoundingClientRect();
    const to = element.getBoundingClientRect();
    cursor.style.setProperty("--cursor-x", `${to.left - from.left}px`);
    cursor.style.setProperty("--cursor-y", `${to.top - from.top}px`);
  }, [target]);
  return (
    <MousePointer2
      ref={ref}
      className={cx(styles.cursor, personShape(person), person === "maya" && styles.besideJoCursor)}
      data-shown={target === undefined ? undefined : ""}
      aria-hidden="true"
    />
  );
};

const CommentCard = ({ comment }: { comment: CommentPhase }) => {
  // What it said stays while it fades out.
  const [phase, setPhase] = useState<Exclude<CommentPhase, "none">>("empty");
  if (comment !== "none" && comment !== phase) setPhase(comment);
  return (
    <div
      className={styles.comment}
      data-shown={comment === "none" ? undefined : ""}
      aria-hidden="true"
    >
      <div className={styles.commentAuthor}>
        <span className={cx(styles.initial, personFill("maya"))}>1</span>
        Maya
      </div>
      <div className={styles.commentText}>
        {phase !== "empty" && <RevealedText text={commentText} by="letter" />}
      </div>
      <div className={styles.commentActions}>
        {phase === "empty" || phase === "written" ? (
          <>
            <span className={styles.sendToAgent}>
              <SquareCheck className={iconStyle} />
              Send to the agent
            </span>
            <span className={styles.submit}>
              Comment
              <CursorAim target="comment-button" at="corner" />
            </span>
          </>
        ) : (
          <span key={phase}>
            <RevealedText
              text={
                phase === "sent" ? "Claude is editing the page…" : "Claude: Done, it’s Goa now."
              }
              by="word"
            />
          </span>
        )}
      </div>
    </div>
  );
};

const useLoweredView = (view: View) => {
  const { prefersReducedMotion } = useDemo();
  const [loweredView, setLoweredView] = useState(view);
  useEffect(() => {
    const timer = setTimeout(() => {
      setLoweredView(view);
    }, loweringTime.total("milliseconds"));
    return () => {
      clearTimeout(timer);
    };
  }, [view]);
  return prefersReducedMotion ? view : loweredView;
};

const demoCaption = (state: DemoState) => {
  if (state.playback === "replying" && state.visitorAnnouncement) return state.visitorAnnouncement;
  switch (state.view) {
    case "box":
      return "Try a poll, a checklist or a desk plan.";
    case "offsite":
      if (state.playback === "replying") return "Pick a city to cast your vote.";
      if (state.offsiteApp === "chatgpt") return "Jo opens the same poll in ChatGPT.";
      if (state.comment !== "none") return "Maya asks Claude to show the winner.";
      if (state.votes.jo) return "Maya sees Jo’s vote in Claude.";
      return "Maya creates a poll in Claude.";
    case "launch":
      return "Check off a task with Jo in ChatGPT.";
    case "seating":
      return "Pick a desk next to a teammate.";
    default:
      return state.view satisfies never;
  }
};

export const PaperBox = () => {
  const { state, dispatch, isPlayingStory, prefersReducedMotion, setIsOnScreen } = useDemo();
  const isHydrated = useIsHydrated();
  const tiltRef = useRef<HTMLDivElement>(null);
  const { view, comment, cursors } = state;
  const loweredView = useLoweredView(view);
  const canTilt =
    !prefersReducedMotion && view === "box" && !isPlayingStory && Object.keys(cursors).length === 0;

  const observe = (element: HTMLDivElement | null) => {
    if (!element) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsOnScreen(entry?.isIntersecting === true);
      },
      { threshold: 0.1 },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  };

  useEffect(() => {
    if (!canTilt) tiltRef.current?.style.removeProperty("transform");
  }, [canTilt]);
  const tiltTowards = (event: PointerEvent<HTMLElement>) => {
    if (!canTilt || event.pointerType === "touch") return;
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const degrees = ((event.clientX - left) / width - 0.5) * 20;
    tiltRef.current?.style.setProperty("transform", `rotateY(${degrees}deg)`);
  };

  return (
    <div onPointerMove={tiltTowards}>
      <p className={styles.screenReaderOnly}>
        An example you can use: an offsite vote and a desk plan that Maya made in Claude, and a
        launch checklist. Jo opens the vote and the checklist in ChatGPT, and each sees what the
        other does.
      </p>
      <p className={styles.caption} aria-hidden="true">
        {demoCaption(state)}
      </p>
      <div ref={observe} className={styles.stage}>
        <div className={cx(styles.groundShadow, shading({ isLit: view === "box" }))} />
        <div ref={tiltRef} className={styles.tilt}>
          <div className={styles.box({ view })}>
            {pages.map(({ id, title, content, edges }) => (
              <section
                key={id}
                aria-label={title}
                className={cx(
                  styles.page({ page: id, isOpen: loweredView === id }),
                  fading({ isShown: isInView(id, loweredView) }),
                )}
                inert={!isHydrated || !isInView(id, view)}
              >
                <AppFrame page={id} title={title} />
                <button
                  type="button"
                  className={styles.bar}
                  aria-label={view === id ? "Back to the overview" : `Turn to ${title}`}
                  onClick={() => {
                    dispatch({ type: "turn", view: view === id ? "box" : id });
                  }}
                >
                  <span className={styles.dot} />
                  <span className={styles.dot} />
                  <span className={styles.dot} />
                  <span className={styles.barTitle}>{title}</span>
                  {view === id ? (
                    <Minimize2 className={styles.barIcon} aria-hidden="true" />
                  ) : (
                    <Maximize2 className={styles.barIcon} aria-hidden="true" />
                  )}
                </button>
                <div className={styles.content}>{content}</div>
                {id !== "seating" && (
                  <div
                    className={cx(styles.shade({ page: id }), shading({ isLit: view === "box" }))}
                  />
                )}
                <RaisedEdges sides={edges} depth="page" isRaised={view === "box"} />
              </section>
            ))}
          </div>
        </div>
        <CommentCard comment={comment} />
        {people.map((person) => (
          <Cursor key={person} person={person} target={cursors[person]} />
        ))}
      </div>
      <output className={styles.screenReaderOnly}>{state.visitorAnnouncement}</output>
      <div className={styles.controls}>
        <div className={styles.switch({ view })}>
          {views.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              className={styles.view}
              aria-pressed={view === id}
              disabled={!isHydrated}
              onClick={() => {
                dispatch({ type: "turn", view: id });
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={styles.playback}
          aria-label={isPlayingStory ? "Pause" : "Play"}
          disabled={!isHydrated}
          onClick={() => {
            dispatch({ type: isPlayingStory ? "pause" : "play" });
          }}
        >
          {isPlayingStory ? (
            <Pause className={iconStyle} aria-hidden="true" />
          ) : (
            <Play className={iconStyle} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
};
