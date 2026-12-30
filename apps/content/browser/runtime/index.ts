import {
  accessEndedMethod,
  canLeaveRequestSchema,
  createRequester,
  type DownloadContents,
  downloadLimits,
  downloadUriPrefix,
  hostContextChangedSchema,
  initializeResultSchema,
  internalError,
  parentCommentsNotificationSchema,
  pageHashMethod,
  pageHashNotificationSchema,
  type PageHostContext,
  parentOriginAttribute,
  refusableResultSchema,
  type RuntimeCapabilities,
  runtimeProtocolVersion,
  teardownRequestSchema,
  watchVersionsNotificationSchema,
} from "@diorama-server/protocol/runtime";
import type {
  DioramaRuntime,
  Capabilities,
  DataClient,
} from "@diorama-server/protocol/runtime-api";
import { pageHashSchema, returnPathFrom } from "@diorama-server/protocol/shell";

import { showAccessNotice } from "./access-notice.ts";
import { onAccessEnded } from "./access.ts";
import { createCommentsRuntime } from "./comments.ts";
import { connectData, hasUnsavedWrites } from "./data.ts";
import { reportErrors } from "./errors.ts";
import { type FramingPeer, framedPeers, framingPeer, offerAsPeer } from "./framed-pages.ts";
import { followHostStyles } from "./host-styles.ts";
import { followHostTheme } from "./theme.ts";
import { watchVersions } from "./versions.ts";

const initializeTimeoutMs = 2_000;

/**
 * Asks the page's `beforeunload` handlers, as leaving would, without leaving. A handler that cancels
 * the event, sets `returnValue` or returns a string keeps the page.
 */
const pageAllowsLeaving = () => {
  const event = document.createEvent("BeforeUnloadEvent");
  // oxlint-disable-next-line typescript/no-deprecated -- the only way to make a BeforeUnloadEvent
  event.initEvent("beforeunload", false, true);
  window.dispatchEvent(event);
  // oxlint-disable-next-line typescript/no-deprecated -- how older pages keep themselves
  return !event.defaultPrevented && event.returnValue === "";
};

const text = (value: string) => [{ type: "text", text: value }];
const done = async () => undefined;
const isRefused = (result: unknown) => refusableResultSchema.parse(result).isError === true;

type DownloadFile = Parameters<Capabilities["download"]["save"]>[0];

const downloadBlob = ({ name, content, type }: DownloadFile) => {
  if (name.length === 0 || name.length > downloadLimits.maxNameLength || /[/\\]/.test(name)) {
    throw new TypeError(
      `A file name has 1 to ${downloadLimits.maxNameLength} characters and no slashes`,
    );
  }
  const blob = new Blob([content], {
    type: type ?? (typeof content === "string" ? "text/plain" : content.type),
  });
  if (blob.type.length > downloadLimits.maxTypeLength) {
    throw new TypeError(`A file type has at most ${downloadLimits.maxTypeLength} characters`);
  }
  if (blob.size > downloadLimits.maxBytes) {
    throw new RangeError(`A file is at most ${downloadLimits.maxBytes / 1024 / 1024} MiB`);
  }
  return blob;
};

const downloadContents = async (file: DownloadFile): Promise<DownloadContents> => {
  const blob = downloadBlob(file);
  const resource = {
    uri: `${downloadUriPrefix}${encodeURIComponent(file.name)}`,
    ...(blob.type === "" ? {} : { mimeType: blob.type }),
  };
  return [
    {
      type: "resource",
      resource:
        typeof file.content === "string"
          ? { ...resource, text: file.content }
          : { ...resource, blob: new Uint8Array(await blob.arrayBuffer()).toBase64() },
    },
  ];
};

const saveInPage = (file: DownloadFile) => {
  const url = URL.createObjectURL(downloadBlob(file));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  // Some browsers read the URL after the click returns.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
};

/** Only a host without data answers null for good: a failure is tried again on the next call. */
const createDataOffer = () => {
  let data: Promise<DataClient | null> | undefined;
  return async () =>
    (data ??= connectData().catch((error: unknown) => {
      data = undefined;
      throw error;
    }));
};

const createHostContext = () => {
  const setTheme = followHostTheme();
  const setStyles = followHostStyles();
  let current: PageHostContext = {};
  return {
    current: () => current,
    /** Views send the whole context each time: styles it no longer has are removed. */
    apply: (context: PageHostContext) => {
      current = context;
      setTheme(context.theme);
      setStyles(context.styles);
      for (const framed of framedPeers()) framed.applyHostContext(context);
    },
  };
};

const allowsLeaving = () =>
  !hasUnsavedWrites() &&
  pageAllowsLeaving() &&
  framedPeers().every((framed) => framed.allowsLeaving());

const tearDownPages = async () => {
  await Promise.all([
    window.diorama.onteardown?.(),
    ...framedPeers().map(async (framed) => framed.teardown()),
  ]);
};

type Offer = { [Name in keyof Capabilities]: () => Promise<Capabilities[Name] | null> };

const runtimeOffering = (offer: Offer): DioramaRuntime => ({
  use: async (name) => (Object.hasOwn(offer, name) ? offer[name]() : null),
});

const createFramedRuntime = (framing: FramingPeer): DioramaRuntime => {
  const { runtime } = framing;
  return runtimeOffering({
    link: async () => {
      const link = await runtime.use("link");
      return link && { open: async (url) => link.open(new URL(url, document.baseURI).href) };
    },
    "model.message": async () => runtime.use("model.message"),
    "model.context": async () => runtime.use("model.context"),
    download: async () => runtime.use("download"),
    data: createDataOffer(),
  });
};

const currentHash = () => pageHashSchema.safeParse(window.location.hash).data ?? "";

const createRuntime = (applyHostContext: (context: PageHostContext) => void) => {
  const parent = window.parent === window ? undefined : window.parent;
  // The content host names the parent it granted this page to; pages it serves outside a frame have none.
  const parentOrigin = document.currentScript?.getAttribute(parentOriginAttribute) ?? undefined;
  const post = (message: object) => {
    if (parentOrigin !== undefined)
      parent?.postMessage({ jsonrpc: "2.0", ...message }, parentOrigin);
  };
  const requester = createRequester(post);
  const { receive } = requester;
  const request: typeof requester.request = async (...args) => {
    if (parent === undefined || parentOrigin === undefined) {
      throw new Error("This page has no host to ask");
    }
    return requester.request(...args);
  };
  let handleComments: ReturnType<typeof createCommentsRuntime> | undefined;
  let watchingVersions = false;
  const page = crypto.randomUUID();
  if (parent) reportErrors({ post, page });
  const sayReady = () => {
    post({
      method: "diorama/page/ready",
      params: { path: returnPathFrom(window.location), hash: currentHash(), page },
    });
  };
  const startPage = () => {
    handleComments = createCommentsRuntime(post);
    sayReady();
  };

  const answerTeardown = async (id: string | number) => {
    try {
      await tearDownPages();
      post({ id, result: {} });
    } catch {
      post({ id, error: { code: internalError, message: "The page's teardown failed" } });
    }
  };

  window.addEventListener("message", (event) => {
    if (event.source !== parent) return;
    if (parentOrigin !== undefined && event.origin !== parentOrigin) return;
    const comments = parentCommentsNotificationSchema.safeParse(event.data);
    if (comments.success) {
      handleComments?.(comments.data);
      return;
    }
    if (receive(event.data)) return;
    const hostContext = hostContextChangedSchema.safeParse(event.data);
    if (hostContext.success) {
      applyHostContext(hostContext.data.params);
      return;
    }
    const teardown = teardownRequestSchema.safeParse(event.data);
    if (teardown.success) {
      void answerTeardown(teardown.data.id);
      return;
    }
    const canLeave = canLeaveRequestSchema.safeParse(event.data);
    if (canLeave.success) {
      post({ id: canLeave.data.id, result: { leave: allowsLeaving() } });
      return;
    }
    const asked = pageHashNotificationSchema.safeParse(event.data);
    if (asked.success) {
      // Without the `#`, an empty hash would reload the page.
      window.location.replace(asked.data.params.hash || "#");
      return;
    }
    if (!watchingVersions && watchVersionsNotificationSchema.safeParse(event.data).success) {
      watchingVersions = true;
      watchVersions(post);
    }
  });

  const ready: Promise<RuntimeCapabilities> = (async () => {
    if (!parent) return { pageDownloads: {} };
    // The page and its comments only need the parent and the document, not a host's answer.
    if (document.readyState === "loading") {
      addEventListener("DOMContentLoaded", startPage, { once: true });
    } else {
      startPage();
    }
    addEventListener("pagehide", () => {
      post({ method: "diorama/page/hide", params: { page } });
    });
    addEventListener("hashchange", () => {
      post({ method: pageHashMethod, params: { hash: currentHash() } });
    });
    // A page restored from the back/forward cache isn't parsed again.
    addEventListener("pageshow", (event) => {
      if (event.persisted) sayReady();
    });
    try {
      const result = await request(
        "ui/initialize",
        { protocolVersion: runtimeProtocolVersion },
        AbortSignal.timeout(initializeTimeoutMs),
      );
      post({ method: "ui/notifications/initialized" });
      const initialized = initializeResultSchema.parse(result);
      if (initialized.hostContext) applyHostContext(initialized.hostContext);
      return initialized.hostCapabilities;
    } catch {
      return {};
    }
  })();

  let reported = { width: 0, height: 0 };
  // `scrollHeight` is never less than the frame's own height, so a frame sized from it can't shrink.
  const reportSize = () => {
    const rect = document.documentElement.getBoundingClientRect();
    const width = Math.ceil(rect.width);
    const height = Math.ceil(rect.height);
    if (width === reported.width && height === reported.height) return;
    reported = { width, height };
    post({ method: "ui/notifications/size-changed", params: reported });
  };
  void ready.then(() => {
    if (parent) new ResizeObserver(reportSize).observe(document.documentElement);
  });

  const hostCapabilities = (
    offered: RuntimeCapabilities,
  ): { [Name in Exclude<keyof Capabilities, "data">]: Capabilities[Name] | null } => ({
    link: offered.openLinks
      ? {
          open: async (url) =>
            isRefused(await request("ui/open-link", { url: new URL(url, document.baseURI).href }))
              ? "refused"
              : "opened",
        }
      : null,
    "model.message": offered.message
      ? {
          send: async (value) =>
            isRefused(await request("ui/message", { role: "user", content: text(value) }))
              ? "refused"
              : "sent",
        }
      : null,
    "model.context": offered.updateModelContext
      ? {
          set: async (value) =>
            request("ui/update-model-context", { content: text(value) }).then(done),
        }
      : null,
    download: offered.downloadFile
      ? {
          save: async (file) => {
            const result = await request("ui/download-file", {
              contents: await downloadContents(file),
            });
            return isRefused(result) ? "refused" : "saved";
          },
        }
      : offered.pageDownloads
        ? {
            save: async (file) => {
              saveInPage(file);
              return "started";
            },
          }
        : null,
  });

  const runtime = runtimeOffering({
    link: async () => hostCapabilities(await ready).link,
    "model.message": async () => hostCapabilities(await ready)["model.message"],
    "model.context": async () => hostCapabilities(await ready)["model.context"],
    download: async () => hostCapabilities(await ready).download,
    data: createDataOffer(),
  });
  return {
    runtime,
    accessEnded: () => {
      if (parent) post({ method: accessEndedMethod, params: {} });
      else showAccessNotice();
    },
  };
};

const start = () => {
  const framing = framingPeer();
  const hostContext = createHostContext();
  const { runtime, accessEnded } = framing
    ? { runtime: createFramedRuntime(framing), accessEnded: () => framing.accessEnded?.() }
    : createRuntime(hostContext.apply);
  onAccessEnded(accessEnded);
  if (framing) hostContext.apply(framing.hostContext());
  offerAsPeer({
    runtime,
    hostContext: hostContext.current,
    applyHostContext: hostContext.apply,
    allowsLeaving,
    teardown: tearDownPages,
    accessEnded,
  });
  return runtime;
};

// oxlint-disable-next-line typescript/no-unnecessary-condition -- declared for pages, which load it first
window.diorama ??= start();
