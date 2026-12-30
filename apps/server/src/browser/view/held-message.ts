import { atom, type createStore } from "jotai";

type MessageOutcome = "sent" | "refused";

type PageMessage = {
  content: readonly { text: string }[];
  author: string;
  mine: boolean;
  send: () => Promise<MessageOutcome>;
};

export type HeldMessage = Omit<PageMessage, "mine" | "send"> & {
  id: string;
  send: () => Promise<void>;
  refuse: () => void;
};

export const heldMessageAtom = atom<HeldMessage>();

export const pauseAfterRefusal = Temporal.Duration.from({ seconds: 10 });
const pausedUntilAtom = atom(0);

export const sendPageMessage = async (
  store: ReturnType<typeof createStore>,
  { content, author, mine, send }: PageMessage,
  signal: AbortSignal,
): Promise<MessageOutcome> => {
  signal.throwIfAborted();
  if (mine) return send();
  if (store.get(heldMessageAtom)) throw new Error("Another message is waiting");
  if (performance.now() < store.get(pausedUntilAtom)) return "refused";
  const { promise, resolve } = Promise.withResolvers<MessageOutcome>();
  const drop = () => {
    resolve("refused");
  };
  signal.addEventListener("abort", drop);
  store.set(heldMessageAtom, {
    id: crypto.randomUUID(),
    content,
    author,
    refuse: () => {
      store.set(pausedUntilAtom, performance.now() + pauseAfterRefusal.total("milliseconds"));
      drop();
    },
    send: async () => {
      signal.throwIfAborted();
      if ((await send()) === "refused") throw new Error("The chat refused the message");
      resolve("sent");
    },
  });
  try {
    return await promise;
  } finally {
    signal.removeEventListener("abort", drop);
    store.set(heldMessageAtom, undefined);
  }
};
