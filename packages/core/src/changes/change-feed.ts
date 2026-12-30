type LookAgain = Record<string, never>;

/** Each topic is about one diorama, org or person, whose id is the change's subject. */
export type Changes = {
  /** A page data write: its change number and the paths it changed. `paths` is `null` when it changed too many. */
  data: { seq: number; paths: readonly string[] | null };
  comments: LookAgain;
  versions: LookAgain;
  /** The end of a membership doesn't send this. */
  access: LookAgain;
  /** A proposal that expires doesn't send this. */
  proposals: LookAgain;
  /** An org's dioramas, including changes that some of its members may not see. */
  "org-library": LookAgain;
  /** What a person pinned, and the dioramas on which they are a guest. */
  "person-library": LookAgain;
  /** A person's connected apps and browser sessions. Expiry and last-use updates don't send this. */
  account: LookAgain;
};

export type ChangeTopic = keyof Changes;

export type ChangeSource<Topic extends ChangeTopic = ChangeTopic> = {
  subjectId: string;
  topic: Topic;
};

export type ChangeListener<Change> = {
  onChange: (change: Change) => void;
  /** The feed listens again or for the first time. Changes made while it did not listen are lost. */
  onOpen: () => void;
};

export type Subscription = AsyncDisposable;

export type ChangeFeed = {
  subscribe: <Topic extends ChangeTopic>(
    source: ChangeSource<Topic>,
    listener: ChangeListener<Changes[Topic]>,
  ) => Subscription;
};
