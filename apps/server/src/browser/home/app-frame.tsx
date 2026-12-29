import { Mic, Plus } from "lucide-react";

import { css, cva, cx } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";

import { AppIcon } from "../app-icon.tsx";

import { useDemo } from "./demo-context.tsx";
import { type AppId, type DemoState, names, type PageId, type Visitor } from "./demo-state.ts";
import { personFill } from "./person-colors.ts";
import { RevealedText } from "./revealed-text.tsx";
import { settling } from "./turning.ts";

type App = {
  person: Visitor;
  name: string;
  placeholder: string;
  surface: string;
  sidebar: string;
  accent: string;
  message: string;
  answer: string | undefined;
  composer: string;
};

const apps: Record<AppId, App> = {
  claude: {
    person: "maya",
    name: "Claude",
    placeholder: "Reply…",
    surface: css({ colorScheme: "light", background: "claude-surface" }),
    sidebar: css({ background: "claude-sidebar" }),
    accent: css({ background: "claude-accent" }),
    message: css({
      borderRadius: "lg",
      background: "claude-message",
      color: "claude-on-message",
    }),
    answer: css({ fontFamily: "[Georgia, 'Times New Roman', serif]" }),
    composer: css({ borderRadius: "lg", background: "background-primary" }),
  },
  chatgpt: {
    person: "jo",
    name: "ChatGPT",
    placeholder: "Ask anything",
    surface: css({ colorScheme: "dark", background: "chatgpt-surface" }),
    sidebar: css({ background: "chatgpt-sidebar" }),
    accent: css({ background: "chatgpt-accent" }),
    message: css({
      borderRadius: "[1.25rem]",
      background: "chatgpt-message",
      color: "chatgpt-on-message",
    }),
    answer: undefined,
    composer: css({ borderRadius: "full", background: "chatgpt-message" }),
  },
};

type Chat = { app: AppId; request: string; answer: string };

const chats: Record<PageId, readonly Chat[]> = {
  offsite: [
    {
      app: "claude",
      request: "Make a page where the team can pick our offsite.",
      answer: "Here it is. Everyone you invite can vote.",
    },
    {
      app: "chatgpt",
      request: "Open the offsite vote Maya shared with me.",
      answer: "Here’s the vote. You can pick a place too.",
    },
  ],
  launch: [
    {
      app: "chatgpt",
      request: "Open the launch checklist Maya shared with me.",
      answer: "Here’s the checklist. You can tick off tasks on it.",
    },
  ],
  seating: [
    {
      app: "claude",
      request: "Make a floor plan where people can book a desk for Friday.",
      answer: "Here it is. Everyone you invite can book a desk.",
    },
  ],
};

const styles = {
  frame: cva({
    base: {
      position: "absolute",
      top: "[calc(-3rem - 2px)]",
      bottom: "[-2px]",
      width: "[calc(35rem + 2px)]",
      pointerEvents: "none",
      fontSize: "text-xs",
      lineHeight: "text-xs",
      // Flush with the page, which has to stay in front of it.
      transform: "[translateZ(-2px)]",
      _narrow: {
        top: "[calc(-9.5rem - 2px)]",
        bottom: "[calc(-3rem - 2px)]",
        width: "[20rem]",
      },
    },
    variants: {
      layout: { regular: { right: "[-2px]" }, mirrored: { left: "[-2px]" } },
    },
  }),
  window: cva({
    base: {
      position: "absolute",
      inset: "0",
      display: "grid",
      gridTemplateRows: "[1.5rem 1.5rem minmax(0, 1fr) auto]",
      overflow: "hidden",
      borderStyle: "solid",
      borderRadius: "lg",
      _narrow: {
        gridTemplateAreas: '["title" "chat" "tab" "page" "composer"]',
        gridTemplateColumns: "[minmax(0, 1fr)]",
        gridTemplateRows: "[1.5rem 6.5rem 1.5rem minmax(0, 1fr) 3rem]",
        borderRadius: "xl",
      },
    },
    variants: {
      layout: {
        regular: {
          gridTemplateAreas:
            '["title title title" "sidebar chat tab" "sidebar chat page" "sidebar composer page"]',
          gridTemplateColumns: "[3rem 12rem minmax(0, 1fr)]",
        },
        mirrored: {
          gridTemplateAreas: '["title title" "tab chat" "page chat" "page composer"]',
          gridTemplateColumns: "[minmax(0, 1fr) 15rem]",
        },
      },
      look: {
        solid: {
          borderWidth: "thick",
          borderColor: "paper-ink",
          color: "text-primary",
        },
        wire: {
          borderWidth: "regular",
          borderColor: "stage-wire",
          color: "stage-wire",
        },
      },
    },
  }),
  title: hstack({
    gridArea: "title",
    paddingInline: "2",
    fontWeight: "medium",
    _narrow: { justifyContent: "center" },
  }),
  tab: hstack({ gridArea: "tab", gap: "1", paddingInline: "2", color: "text-secondary" }),
  sidebar: flex({ gridArea: "sidebar", direction: "column", gap: "2", padding: "2" }),
  wideOnly: css({ _narrow: { display: "none" } }),
  mark: css({ width: "3", height: "3", borderRadius: "full" }),
  oldChat: css({ height: "1", borderRadius: "full", background: "border-primary" }),
  chat: flex({
    gridArea: "chat",
    direction: "column",
    gap: "3",
    minWidth: "0",
    padding: "3",
    _narrow: { gap: "2", paddingBlock: "2" },
  }),
  message: css({ alignSelf: "flex-end", maxWidth: "[90%]", paddingInline: "3", paddingBlock: "2" }),
  opened: hstack({ gap: "1", color: "text-secondary", _narrow: { display: "none" } }),
  composer: hstack({
    gridArea: "composer",
    alignSelf: "center",
    gap: "1",
    marginInline: "3",
    marginBlock: "2",
    paddingInline: "2",
    paddingBlock: "1",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-primary",
    color: "text-secondary",
  }),
  icon: css({ width: "3", height: "3" }),
  microphone: css({ width: "3", height: "3", marginInlineStart: "auto" }),
  windows: css({ position: "absolute", inset: "0" }),
  crossfade: cva({
    base: {
      transitionProperty: "[opacity]",
      transitionDuration: "[0.3s]",
      _motionReduce: { transitionDuration: "[0s]" },
    },
    variants: { isShown: { true: { opacity: "1" }, false: { opacity: "0" } } },
  }),
  wireTitle: css({
    gridArea: "title",
    borderBottomWidth: "regular",
    borderBottomStyle: "solid",
    borderBottomColor: "stage-wire",
  }),
  wireSidebar: css({
    borderInlineEndWidth: "regular",
    borderInlineEndStyle: "solid",
    borderInlineEndColor: "stage-wire",
  }),
  wireMark: css({ background: "stage-wire" }),
  wireMessage: css({
    alignSelf: "flex-end",
    width: "[80%]",
    height: "[2.5rem]",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "stage-wire",
    borderRadius: "lg",
  }),
  wireLine: css({ height: "1", borderRadius: "full", background: "stage-wire" }),
  wireComposer: css({
    gridArea: "composer",
    height: "6",
    marginInline: "3",
    marginBlock: "2",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "stage-wire",
    borderRadius: "full",
  }),
};

const replyTo = (comment: DemoState["comment"]) => {
  if (comment === "sent") return "Reading your comment…";
  if (comment === "answered") return "Done, it’s Copenhagen now.";
  return undefined;
};

type Layout = "regular" | "mirrored";

/** Launch is mirrored, because the box's other wall is on its left. */
const layoutOf = (page: PageId): Layout => (page === "launch" ? "mirrored" : "regular");

const Wireframe = ({ layout, isShown }: { layout: Layout; isShown: boolean }) => (
  <div
    className={cx(styles.window({ layout, look: "wire" }), styles.crossfade({ isShown }))}
    aria-hidden="true"
  >
    <div className={styles.wireTitle} />
    {layout === "regular" && (
      <div className={cx(styles.sidebar, styles.wideOnly, styles.wireSidebar)}>
        <span className={cx(styles.mark, styles.wireMark)} />
        {[1, 2, 3, 4].map((row) => (
          <span key={row} className={styles.wireLine} />
        ))}
      </div>
    )}
    <div className={styles.chat}>
      <div className={styles.wireMessage} />
      <div className={styles.wireLine} />
      <div className={styles.wireLine} />
    </div>
    <div className={styles.wireComposer} />
  </div>
);

type ChatWindowProps = {
  chat: Chat;
  title: string;
  layout: Layout;
  isOpen: boolean;
  /** Stays opaque beneath the next window, so that nothing shows through as they swap. */
  isBase: boolean;
  reply: string | undefined;
};

const ChatWindow = ({ chat, title, layout, isOpen, isBase, reply }: ChatWindowProps) => {
  const app = apps[chat.app];
  return (
    <div
      className={cx(
        styles.window({ layout, look: "solid" }),
        app.surface,
        styles.crossfade({ isShown: isOpen || isBase }),
      )}
      aria-hidden={!isOpen}
    >
      <div className={cx(styles.title, personFill(app.person))}>
        {names[app.person]}, in {app.name}
      </div>
      {layout === "regular" && (
        <div className={cx(styles.sidebar, styles.wideOnly, app.sidebar)} aria-hidden="true">
          <span className={cx(styles.mark, app.accent)} />
          {[1, 2, 3, 4].map((row) => (
            <span key={row} className={styles.oldChat} />
          ))}
        </div>
      )}
      <div className={styles.chat}>
        <div className={cx(styles.message, app.message)}>{chat.request}</div>
        <div className={styles.opened}>
          <AppIcon />
          Opened {title}
        </div>
        <div key={reply} className={app.answer}>
          {reply === undefined ? chat.answer : <RevealedText text={reply} by="word" />}
        </div>
      </div>
      <div className={cx(styles.composer, app.composer)} aria-hidden="true">
        <Plus className={styles.icon} />
        {app.placeholder}
        <Mic className={styles.microphone} />
      </div>
      <div className={styles.tab} aria-hidden="true">
        <AppIcon />
        Diorama
      </div>
    </div>
  );
};

export const AppFrame = ({ page, title }: { page: PageId; title: string }) => {
  const { state } = useDemo();
  const layout = layoutOf(page);
  return (
    <div className={styles.frame({ layout })}>
      <Wireframe layout={layout} isShown={page !== "seating" || state.view === "seating"} />
      <div className={cx(styles.windows, settling({ isShown: state.view === page }))}>
        {chats[page].map((chat, index) => (
          <ChatWindow
            key={chat.app}
            chat={chat}
            title={title}
            layout={layout}
            isOpen={page !== "offsite" || state.offsiteApp === chat.app}
            isBase={index === 0}
            reply={page === "offsite" && chat.app === "claude" ? replyTo(state.comment) : undefined}
          />
        ))}
      </div>
    </div>
  );
};
