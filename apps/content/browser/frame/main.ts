import {
  frameAncestorParam,
  type FromFrame,
  frameConnectSchema,
  framedPageSandbox,
  isFromFrame,
  pageFrameAllow,
  toFrameSchema,
} from "@diorama-server/protocol/frame";

/** Frames the diorama's host for the view; see frame-architecture.mdx in the docs. */
const connect = (port: MessagePort) => {
  let page: HTMLIFrameElement | undefined;
  let pageOrigin: string | undefined;
  const send = (message: FromFrame) => {
    port.postMessage(message);
  };

  window.addEventListener("message", (event: MessageEvent) => {
    if (
      page !== undefined &&
      pageOrigin !== undefined &&
      isFromFrame(event, page.contentWindow, pageOrigin)
    ) {
      send({ type: "message", data: event.data });
    }
  });

  port.addEventListener("message", (event) => {
    const message = toFrameSchema.safeParse(event.data);
    if (!message.success) return;
    if (message.data.type === "post") {
      if (pageOrigin !== undefined) page?.contentWindow?.postMessage(message.data.data, pageOrigin);
      return;
    }
    if (message.data.type === "color-scheme") {
      document.documentElement.style.colorScheme = message.data.scheme;
      return;
    }
    const origin = new URL(message.data.url).origin;
    // One diorama per connection: a page's links can't take this frame to another's host.
    if (pageOrigin !== undefined && origin !== pageOrigin) return;
    pageOrigin = origin;
    if (page === undefined) {
      page = document.createElement("iframe");
      page.title = "Diorama";
      page.sandbox.value = framedPageSandbox;
      page.allow = pageFrameAllow(origin);
      page.addEventListener("load", () => {
        send({ type: "load" });
      });
      page.src = message.data.url;
      document.body.append(page);
    } else {
      page.contentWindow?.location.replace(message.data.url);
    }
  });
  port.start();
  send({ type: "connected" });
};

/** frame-ancestors already lets only these frame this page; the nearest is the only one heard. */
const parentOrigin = new URLSearchParams(window.location.search).get(frameAncestorParam);
const controller = new AbortController();
window.addEventListener(
  "message",
  (event: MessageEvent) => {
    const [port] = event.ports;
    if (event.source !== window.parent || event.origin !== parentOrigin || port === undefined) {
      return;
    }
    if (!frameConnectSchema.safeParse(event.data).success) return;
    controller.abort();
    connect(port);
  },
  { signal: controller.signal },
);
