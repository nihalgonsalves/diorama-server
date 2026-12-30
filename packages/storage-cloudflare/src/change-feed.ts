import type { ChangeFeed, ChangeSource } from "@diorama-server/core/changes/change-feed";
import { changeSchemas } from "@diorama-server/core/changes/change-schemas";

import type { Socket } from "./operations.ts";
import { notice, ping } from "./wire.ts";

const firstRetryDelay = 100;
const maxRetryDelay = 5000;
/** The object answers pings without waking. */
const pingInterval = 20_000;

/** One socket for each subscription: on Workers, a request can't use a socket that another one opened. */
export const createSocketChangeFeed = (
  openSocket: (source: ChangeSource) => Promise<Socket>,
): ChangeFeed => ({
  subscribe: ({ subjectId, topic }, { onChange, onOpen }) => {
    const changeSchema = changeSchemas[topic];
    let socket: Socket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let failures = 0;
    let isStopped = false;

    const retryLater = () => {
      clearInterval(heartbeat);
      if (isStopped) return;
      const delay = Math.min(firstRetryDelay * 2 ** failures, maxRetryDelay);
      failures += 1;
      // oxlint-disable-next-line no-use-before-define -- each one starts the other
      retry = setTimeout(() => void open(), delay * (0.5 + Math.random() / 2));
    };

    const listenOn = (opened: Socket) => {
      let heardSincePing = true;
      const lost = () => {
        if (socket !== opened) return;
        socket = undefined;
        retryLater();
      };
      opened.addEventListener("message", ({ data }) => {
        heardSincePing = true;
        const read = notice.safeDecode(String(data));
        if (!read.success || read.data.topic !== topic) return;
        const change = changeSchema.safeParse(read.data.change);
        if (change.success) onChange(change.data);
      });
      opened.addEventListener("close", lost);
      opened.addEventListener("error", lost);
      heartbeat = setInterval(() => {
        if (heardSincePing) {
          heardSincePing = false;
          opened.send(ping);
        } else {
          lost();
          opened.close();
        }
      }, pingInterval);
    };

    const open = async () => {
      try {
        const opened = await openSocket({ subjectId, topic });
        if (isStopped) {
          opened.close();
          return;
        }
        socket = opened;
        failures = 0;
        listenOn(opened);
        onOpen();
      } catch {
        retryLater();
      }
    };
    void open();

    return {
      [Symbol.asyncDispose]: async () => {
        isStopped = true;
        clearTimeout(retry);
        clearInterval(heartbeat);
        socket?.close();
      },
    };
  },
});
