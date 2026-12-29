export type Visitor = "maya" | "jo" | "you";
export type Voter = Visitor | "zoe" | "ali" | "sam" | "kim";
export type PlaceId = "lisbon" | "copenhagen" | "lake-bled";
export type TaskId = "beta" | "notes" | "store" | "announce";
export type DeskId = 1 | 2 | 3 | 4 | 5 | 6;
export type PageId = "offsite" | "launch" | "seating";
export type View = "box" | PageId;
export type AppId = "claude" | "chatgpt";
export type CommentPhase = "none" | "empty" | "written" | "sent" | "answered";
export type Target =
  | `place-${PlaceId}`
  | `task-${TaskId}`
  | `desk-${DeskId}`
  | "picture"
  | "comment-button";

export const commentText = "Copenhagen is winning. Show that?";

export const names: Record<Voter, string> = {
  maya: "Maya",
  jo: "Jo",
  you: "You",
  zoe: "Zoe",
  ali: "Ali",
  sam: "Sam",
  kim: "Kim",
};

type Change =
  | { type: "turn"; view: View }
  | { type: "open-offsite"; in: AppId }
  | { type: "point"; who: Visitor; at: Target }
  | { type: "leave"; who: Visitor }
  | { type: "vote"; who: Visitor; place: PlaceId }
  | { type: "toggle-task"; task: TaskId }
  | { type: "sit"; who: Visitor; desk: DeskId }
  | { type: "comment"; phase: CommentPhase }
  | { type: "show-winner" };

type Step = { after: number; change: Change; visitorAnnouncement?: string };

export type DemoState = {
  view: View;
  offsiteApp: AppId;
  visitorAnnouncement: string;
  votes: Partial<Record<Voter, PlaceId>>;
  picture: PlaceId;
  doneTasks: ReadonlySet<TaskId>;
  desks: Partial<Record<DeskId, Voter>>;
  comment: CommentPhase;
  cursors: Partial<Record<Visitor, Target>>;
  answeredPages: ReadonlySet<PageId>;
  playback: "automatic" | "playing" | "paused" | "replying";
  steps: readonly Step[];
};

export type DemoAction =
  | { type: "next-step" }
  | { type: "play" }
  | { type: "pause" }
  | { type: "turn"; view: View }
  | { type: "vote"; place: PlaceId }
  | { type: "toggle-task"; task: TaskId }
  | { type: "sit"; desk: DeskId };

const story: readonly Step[] = [
  { after: 1400, change: { type: "turn", view: "offsite" } },
  { after: 2400, change: { type: "point", who: "maya", at: "place-copenhagen" } },
  { after: 1100, change: { type: "vote", who: "maya", place: "copenhagen" } },
  { after: 900, change: { type: "leave", who: "maya" } },
  { after: 400, change: { type: "open-offsite", in: "chatgpt" } },
  { after: 1700, change: { type: "point", who: "jo", at: "place-copenhagen" } },
  { after: 1100, change: { type: "vote", who: "jo", place: "copenhagen" } },
  { after: 900, change: { type: "leave", who: "jo" } },
  { after: 400, change: { type: "open-offsite", in: "claude" } },
  { after: 1400, change: { type: "point", who: "maya", at: "picture" } },
  {
    after: 1100,
    change: { type: "comment", phase: "empty" },
  },
  { after: 700, change: { type: "comment", phase: "written" } },
  { after: 1600, change: { type: "point", who: "maya", at: "comment-button" } },
  {
    after: 1100,
    change: { type: "comment", phase: "sent" },
  },
  { after: 300, change: { type: "leave", who: "maya" } },
  { after: 1500, change: { type: "show-winner" } },
  { after: 400, change: { type: "comment", phase: "answered" } },
  { after: 2200, change: { type: "comment", phase: "none" } },
  { after: 300, change: { type: "turn", view: "launch" } },
  { after: 1400, change: { type: "point", who: "jo", at: "task-notes" } },
  { after: 1100, change: { type: "toggle-task", task: "notes" } },
  { after: 500, change: { type: "point", who: "maya", at: "task-store" } },
  { after: 1100, change: { type: "toggle-task", task: "store" } },
  { after: 1300, change: { type: "leave", who: "maya" } },
  { after: 0, change: { type: "leave", who: "jo" } },
  { after: 200, change: { type: "turn", view: "box" } },
  { after: 1400, change: { type: "point", who: "jo", at: "desk-4" } },
  { after: 1100, change: { type: "sit", who: "jo", desk: 4 } },
  { after: 1300, change: { type: "leave", who: "jo" } },
];

export const initialState: DemoState = {
  view: "box",
  offsiteApp: "claude",
  visitorAnnouncement: "",
  votes: { zoe: "lisbon", ali: "lisbon", sam: "copenhagen", kim: "lake-bled" },
  picture: "lisbon",
  doneTasks: new Set<TaskId>(["beta"]),
  desks: { 1: "maya", 3: "zoe", 5: "ali" },
  comment: "none",
  cursors: {},
  answeredPages: new Set<PageId>(),
  playback: "automatic",
  steps: story,
};

const toggled = <T>(values: ReadonlySet<T>, value: T): ReadonlySet<T> =>
  values.has(value) ? values.difference(new Set([value])) : values.union(new Set([value]));

export const deskIds: readonly DeskId[] = [1, 2, 3, 4, 5, 6];

const withoutPerson = (desks: DemoState["desks"], person: Voter): DemoState["desks"] =>
  Object.fromEntries(Object.entries(desks).filter(([, occupant]) => occupant !== person));

const applyChange = (state: DemoState, change: Change): DemoState => {
  switch (change.type) {
    case "turn":
      return change.view === "offsite"
        ? { ...state, view: change.view, offsiteApp: "claude" }
        : { ...state, view: change.view };
    case "open-offsite":
      return { ...state, offsiteApp: change.in };
    case "point":
      return { ...state, cursors: { ...state.cursors, [change.who]: change.at } };
    case "leave": {
      const { [change.who]: _left, ...cursors } = state.cursors;
      return { ...state, cursors };
    }
    case "vote":
      return { ...state, votes: { ...state.votes, [change.who]: change.place } };
    case "toggle-task":
      return { ...state, doneTasks: toggled(state.doneTasks, change.task) };
    case "sit": {
      const isLeaving = state.desks[change.desk] === change.who;
      const desks = withoutPerson(state.desks, change.who);
      return { ...state, desks: isLeaving ? desks : { ...desks, [change.desk]: change.who } };
    }
    case "comment":
      return { ...state, comment: change.phase };
    case "show-winner":
      return { ...state, picture: "copenhagen" };
    default:
      return change satisfies never;
  }
};

const joAnswers = (at: Target, change: Change, visitorAnnouncement: string): readonly Step[] => [
  { after: 600, change: { type: "point", who: "jo", at } },
  { after: 1100, change, visitorAnnouncement },
  { after: 1500, change: { type: "leave", who: "jo" } },
];

const joAnswerOn = (page: PageId, state: DemoState): readonly Step[] => {
  switch (page) {
    case "offsite":
      return state.votes.jo === undefined
        ? joAnswers(
            "place-copenhagen",
            { type: "vote", who: "jo", place: "copenhagen" },
            "Jo voted in ChatGPT.",
          )
        : [];
    case "launch":
      return state.doneTasks.has("notes")
        ? []
        : joAnswers(
            "task-notes",
            { type: "toggle-task", task: "notes" },
            "Jo finished the release notes in ChatGPT.",
          );
    case "seating": {
      const freeDesk = deskIds.find((desk) => state.desks[desk] === undefined);
      return freeDesk === undefined || Object.values(state.desks).includes("jo")
        ? []
        : joAnswers(
            `desk-${freeDesk}`,
            { type: "sit", who: "jo", desk: freeDesk },
            "Jo booked a desk in ChatGPT.",
          );
    }
    default:
      return page satisfies never;
  }
};

const takeOver = (state: DemoState): DemoState => ({
  ...state,
  comment: "none",
  cursors: {},
  visitorAnnouncement: "",
  playback: "replying",
  steps: [],
});

const visitorChanges = (
  state: DemoState,
  page: PageId,
  change: Change,
  visitorAnnouncement: string,
): DemoState => {
  const changed = { ...applyChange(takeOver(state), change), visitorAnnouncement };
  if (state.answeredPages.has(page)) return changed;
  return {
    ...changed,
    answeredPages: state.answeredPages.union(new Set([page])),
    steps: joAnswerOn(page, changed),
  };
};

export const demoReducer = (state: DemoState, action: DemoAction): DemoState => {
  switch (action.type) {
    case "next-step": {
      const [step, ...steps] = state.steps;
      if (!step) return state;
      const changed = applyChange(state, step.change);
      return {
        ...changed,
        steps,
        visitorAnnouncement: step.visitorAnnouncement ?? changed.visitorAnnouncement,
      };
    }
    case "play":
      return state.steps.length > 0 && state.playback !== "replying"
        ? { ...state, playback: "playing" }
        : { ...initialState, playback: "playing" };
    case "pause":
      return { ...state, playback: "paused" };
    case "turn":
      return applyChange(takeOver(state), action);
    case "vote":
      return visitorChanges(state, "offsite", { ...action, who: "you" }, "You voted.");
    case "toggle-task":
      return visitorChanges(
        state,
        "launch",
        action,
        state.doneTasks.has(action.task) ? "You unticked a task." : "You ticked a task.",
      );
    case "sit": {
      const occupant = state.desks[action.desk];
      if (occupant !== undefined && occupant !== "you") {
        return {
          ...takeOver(state),
          visitorAnnouncement: `${names[occupant]} has booked that desk.`,
        };
      }
      return visitorChanges(
        state,
        "seating",
        { ...action, who: "you" },
        occupant === "you" ? "You gave up your desk." : "You booked a desk.",
      );
    }
    default:
      return action satisfies never;
  }
};
