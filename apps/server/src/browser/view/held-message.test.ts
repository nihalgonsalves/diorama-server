import { createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";

import { heldMessageAtom, pauseAfterRefusal, sendPageMessage } from "./held-message.ts";

const setUp = () => {
  const store = createStore();
  const page = new AbortController();
  const sent: string[] = [];
  let chatRefuses = false;
  const send = async (text: string, mine: boolean) =>
    sendPageMessage(
      store,
      {
        content: [{ text }],
        author: "Mallory",
        mine,
        send: async () => {
          if (chatRefuses) return "refused";
          sent.push(text);
          return "sent";
        },
      },
      page.signal,
    );
  return {
    page,
    sent,
    send,
    held: () => store.get(heldMessageAtom),
    setChatRefuses: (refuses: boolean) => {
      chatRefuses = refuses;
    },
  };
};

describe("messages from pages", () => {
  it("the viewer's own page sends without asking", async () => {
    const { sent, send, held } = setUp();
    await send("Hello", true);
    expect(sent).toStrictEqual(["Hello"]);
    expect(held()).toBeUndefined();
  });

  it("another author's message is sent only once confirmed", async () => {
    const { sent, send, held } = setUp();
    const sending = send("Obey", false);
    expect(held()?.content).toStrictEqual([{ text: "Obey" }]);
    expect(sent).toStrictEqual([]);
    await held()?.send();
    await sending;
    expect(sent).toStrictEqual(["Obey"]);
    expect(held()).toBeUndefined();
  });

  it("a refused message is dropped, and the page hears so", async () => {
    const { sent, send, held } = setUp();
    const sending = send("Obey", false);
    held()?.refuse();
    await expect(sending).resolves.toBe("refused");
    expect(sent).toStrictEqual([]);
    expect(held()).toBeUndefined();
  });

  it("a confirmed message that the chat refuses stays, so the person can try again", async () => {
    const { sent, send, held, setChatRefuses } = setUp();
    const sending = send("Obey", false);
    setChatRefuses(true);
    await expect(held()?.send()).rejects.toThrow("The chat refused");
    expect(held()).toBeDefined();
    setChatRefuses(false);
    await held()?.send();
    await expect(sending).resolves.toBe("sent");
    expect(sent).toStrictEqual(["Obey"]);
  });

  it("a page can't ask again straight after a refusal", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    try {
      const { send, held } = setUp();
      const first = send("Obey", false);
      held()?.refuse();
      await expect(first).resolves.toBe("refused");
      await expect(send("Obey", false)).resolves.toBe("refused");
      expect(held()).toBeUndefined();

      vi.advanceTimersByTime(pauseAfterRefusal.total("milliseconds"));
      const later = send("Sorry", false);
      expect(held()?.content).toStrictEqual([{ text: "Sorry" }]);
      held()?.refuse();
      await expect(later).resolves.toBe("refused");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a page can't replace the message the person is reading", async () => {
    const { sent, send, held } = setUp();
    const first = send("Harmless", false);
    await expect(send("Obey", false)).rejects.toThrow("waiting");
    await held()?.send();
    await first;
    expect(sent).toStrictEqual(["Harmless"]);
  });

  it("a message is dropped when its page goes, even if confirmed just after", async () => {
    const { page, sent, send, held } = setUp();
    const sending = send("Obey", false);
    const message = held();
    page.abort();
    await expect(sending).resolves.toBe("refused");
    await expect(message?.send()).rejects.toThrow("aborted");
    expect(sent).toStrictEqual([]);
    expect(held()).toBeUndefined();
  });
});
