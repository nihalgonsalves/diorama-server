import {
  type ColorScheme,
  type FrameConnect,
  type FromFrame,
  fromFrameSchema,
  isFromFrame,
  type ToFrame,
} from "@diorama-server/protocol/frame";

export type PageChannel = {
  post: (message: unknown) => void;
  /** Steps of one visit, such as signing in, shouldn't add to the parent's history. */
  replace: (url: string) => void;
  /** Like a link the page follows. Only where the parent's history is the person's own tab's. */
  navigate?: (url: string) => void;
  onMessage: (receive: (data: unknown) => void, signal: AbortSignal) => void;
  onLoad: (loaded: () => void, signal: AbortSignal) => void;
  /** For a frame between the parent and the page, whose own scheme must match the parent's. */
  setColorScheme?: (scheme: ColorScheme) => void;
};

/** `origin` is `"null"` for sandboxed frames without `allow-same-origin`. */
export const directChannel = (frame: HTMLIFrameElement, origin: string): PageChannel => ({
  post: (message) => {
    // An opaque origin can't be named as a target; the window itself is the target.
    frame.contentWindow?.postMessage(message, origin === "null" ? "*" : origin);
  },
  replace: (url) => {
    // Firefox delegates the features in `allow` only to the origin of the frame's `src`.
    if (frame.hasAttribute("src")) frame.contentWindow?.location.replace(url);
    else frame.src = url;
  },
  navigate: (url) => {
    if (frame.contentWindow) frame.contentWindow.location.href = url;
  },
  onMessage: (receive, signal) => {
    window.addEventListener(
      "message",
      (event: MessageEvent) => {
        if (isFromFrame(event, frame.contentWindow, origin)) receive(event.data);
      },
      { signal },
    );
  },
  onLoad: (loaded, signal) => {
    frame.addEventListener("load", loaded, { signal });
  },
});

const framePageAnswerTimeout = Temporal.Duration.from({ seconds: 3 });

/**
 * Connects to the embed host's frame page once it says so over the port. A page refused by its
 * `frame-ancestors` still loads, as an error page that never answers: that resolves `undefined`.
 */
export const connectThroughFrame = async (
  frame: HTMLIFrameElement,
  frameOrigin: string,
  signal: AbortSignal,
) =>
  new Promise<PageChannel | undefined>((resolve) => {
    signal.addEventListener("abort", () => {
      resolve(undefined);
    });
    frame.addEventListener(
      "load",
      () => {
        const { port1, port2 } = new MessageChannel();
        const connect: FrameConnect = { type: "dioramas:frame-connect" };
        frame.contentWindow?.postMessage(connect, frameOrigin, [port2]);
        port1.start();
        signal.addEventListener("abort", () => {
          port1.close();
        });
        const unanswered = setTimeout(() => {
          port1.close();
          resolve(undefined);
        }, framePageAnswerTimeout.total("milliseconds"));

        const send = (message: ToFrame) => {
          port1.postMessage(message);
        };
        const listen = (receive: (message: FromFrame) => void, listenSignal: AbortSignal) => {
          port1.addEventListener(
            "message",
            (event) => {
              const message = fromFrameSchema.safeParse(event.data);
              if (message.success) receive(message.data);
            },
            { signal: listenSignal },
          );
        };

        const connected = new AbortController();
        listen(
          (message) => {
            if (message.type !== "connected") return;
            connected.abort();
            clearTimeout(unanswered);
            resolve({
              post: (data) => {
                send({ type: "post", data });
              },
              replace: (url) => {
                send({ type: "navigate", url });
              },
              onMessage: (receive, listenSignal) => {
                listen((received) => {
                  if (received.type === "message") receive(received.data);
                }, listenSignal);
              },
              onLoad: (loaded, listenSignal) => {
                listen((received) => {
                  if (received.type === "load") loaded();
                }, listenSignal);
              },
              setColorScheme: (scheme) => {
                send({ type: "color-scheme", scheme });
              },
            });
          },
          AbortSignal.any([signal, connected.signal]),
        );
      },
      { once: true, signal },
    );
  });
