export type DioramaChanges = {
  /** A page data write: its change number and the paths it changed. `paths` is `null` when it changed too many. */
  data: { seq: number; paths: readonly string[] | null };
  comments: Record<string, never>;
  versions: Record<string, never>;
  /** The end of a membership doesn't send this. */
  access: Record<string, never>;
  /** A proposal that expires doesn't send this. */
  proposals: Record<string, never>;
};

export type ChangeTopic = keyof DioramaChanges;

export type ChangeListener<Change> = {
  onChange: (change: Change) => void;
  /** The feed listens again or for the first time. Changes made while it did not listen are lost. */
  onOpen: () => void;
};

export type Subscription = AsyncDisposable;

export type ChangeFeed = {
  subscribe: <Topic extends ChangeTopic>(
    dioramaId: string,
    topic: Topic,
    listener: ChangeListener<DioramaChanges[Topic]>,
  ) => Subscription;
};
