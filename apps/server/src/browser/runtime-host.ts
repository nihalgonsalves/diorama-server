import type { TypeId } from "@diorama-server/core/type-ids";
import {
  anyRequestSchema,
  canLeaveMethod,
  canLeaveResultSchema,
  createRequester,
  currentVersionNotificationSchema,
  type DownloadContents,
  internalError,
  invalidParams,
  methodNotFound,
  pageNavigationNotificationSchema,
  type PageCommentsNotification,
  type PageError,
  pageErrorNotificationSchema,
  pageCommentsNotificationSchema,
  pageHashMethod,
  type PageRequest,
  pageNotificationSchema,
  pageRequestSchema,
  type PageHostContext,
  type ParentCommentsMessage,
  type RuntimeCapabilities,
  runtimeProtocolVersion,
  watchVersionsMethod,
} from "@diorama-server/protocol/runtime";

import { version } from "../shared/version.ts";

import type { PageChannel } from "./page-channel.ts";
import { initialPageState, nextPageState, type PageEvent, type PageState } from "./page-state.ts";

const pageRequestMethods = new Set<string>(
  pageRequestSchema.def.options.flatMap((option) => option.shape.method.def.values),
);

/** After a frame's `load`, how long messages its pages sent earlier may take to arrive. */
const messagesAfterLoad = Temporal.Duration.from({ milliseconds: 250 });

/** Long enough for a busy page to answer, short enough not to hold a new version back. */
const canLeaveTimeout = Temporal.Duration.from({ seconds: 1 });

type TextBlocks = Extract<PageRequest, { method: "ui/message" }>["params"]["content"];

/** What the comments UI hears of the page; it is never forwarded to a host. */
export type PageComments = {
  handle: (message: PageCommentsNotification) => void;
  pageChanged: (page: PageState) => void;
};

/** A capability is offered when its handler is given. */
export type RuntimeHandlers = {
  openLink?: ((url: string) => Promise<"opened" | "refused">) | undefined;
  message?: ((content: TextBlocks) => Promise<"sent" | "refused">) | undefined;
  updateModelContext?: ((content: TextBlocks) => Promise<unknown>) | undefined;
  downloadFile?:
    | ((contents: DownloadContents) => Promise<{ isError?: boolean | undefined }>)
    | undefined;
  /** The page saves files itself, from its own host. */
  pageDownloads?: boolean;
  sizeChanged?: (size: { width?: number | undefined; height: number }) => void;
  comments?: PageComments;
  pageChanged?: (page: PageState) => void;
  hashChanged?: (hash: string) => void;
  pageFailed?: (error: PageError) => void;
  initialized?: () => void;
  currentVersion?: (versionId: TypeId<"ver">) => void;
};

/**
 * The parent's side of the runtime protocol for one framed page. Only messages the channel says
 * are that page's are read, and only the methods offered are answered.
 */
export const connectRuntimeHost = ({
  channel,
  handlers,
  hostContext = {},
}: {
  channel: PageChannel;
  handlers: RuntimeHandlers;
  hostContext?: PageHostContext;
}) => {
  let currentContext = hostContext;
  const capabilities: RuntimeCapabilities = {
    ...(handlers.openLink ? { openLinks: {} } : {}),
    ...(handlers.message ? { message: {} } : {}),
    ...(handlers.updateModelContext ? { updateModelContext: {} } : {}),
    ...(handlers.downloadFile ? { downloadFile: {} } : {}),
    ...(handlers.pageDownloads === true ? { pageDownloads: {} } : {}),
  };

  const post = (message: object) => {
    channel.post({ jsonrpc: "2.0", ...message });
  };

  // As MCP Apps hosts do, nothing is requested of the page before it says it's initialized.
  let initialized = false;
  let page = initialPageState;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let signInLoadDue = false;
  const pageEvent = (event: PageEvent) => {
    const next = nextPageState(page, event);
    if (next === page) return;
    page = next;
    if (page.status === "without-runtime") handlers.hashChanged?.("");
    handlers.comments?.pageChanged(page);
    handlers.pageChanged?.(page);
  };
  const requester = createRequester(post);

  const handle = async (request: PageRequest) => {
    switch (request.method) {
      case "ui/initialize":
        // A page that reloaded itself starts over.
        initialized = false;
        return {
          protocolVersion: runtimeProtocolVersion,
          hostInfo: { name: "diorama", version },
          hostCapabilities: capabilities,
          hostContext: currentContext,
        };
      case "ui/open-link":
        if (!handlers.openLink) return undefined;
        return { isError: (await handlers.openLink(request.params.url)) === "refused" };
      case "ui/message":
        if (!handlers.message) return undefined;
        return { isError: (await handlers.message(request.params.content)) === "refused" };
      case "ui/update-model-context":
        if (!handlers.updateModelContext) return undefined;
        await handlers.updateModelContext(request.params.content);
        return {};
      case "ui/download-file": {
        if (!handlers.downloadFile) return undefined;
        const { isError } = await handlers.downloadFile(request.params.contents);
        return { isError: isError === true };
      }
      default:
        return undefined;
    }
  };

  const receive = (data: unknown) => {
    const comments = pageCommentsNotificationSchema.safeParse(data);
    if (comments.success) {
      handlers.comments?.handle(comments.data);
      return;
    }

    const navigation = pageNavigationNotificationSchema.safeParse(data);
    if (navigation.success) {
      switch (navigation.data.method) {
        case "diorama/page/ready": {
          // Pages whose initialize fails still have their host to ask.
          if (handlers.currentVersion) post({ method: watchVersionsMethod, params: {} });
          const { path, hash, page: id } = navigation.data.params;
          handlers.hashChanged?.(hash ?? "");
          pageEvent({ type: "ready", id, path });
          break;
        }
        case "diorama/page/hide":
          pageEvent({ type: "hide", id: navigation.data.params?.page });
          break;
        case pageHashMethod:
          handlers.hashChanged?.(navigation.data.params.hash);
          break;
      }
      return;
    }

    const failure = pageErrorNotificationSchema.safeParse(data);
    if (failure.success) {
      handlers.pageFailed?.(failure.data.params);
      return;
    }

    const current = currentVersionNotificationSchema.safeParse(data);
    if (current.success) {
      handlers.currentVersion?.(current.data.params.versionId);
      return;
    }

    const notification = pageNotificationSchema.safeParse(data);
    if (notification.success) {
      if (notification.data.method === "ui/notifications/initialized") {
        initialized = true;
        handlers.initialized?.();
      } else handlers.sizeChanged?.(notification.data.params);
      return;
    }

    const request = pageRequestSchema.safeParse(data);
    if (!request.success) {
      const refused = anyRequestSchema.safeParse(data);
      if (refused.success) {
        const { id, method } = refused.data;
        post({
          id,
          error: pageRequestMethods.has(method)
            ? { code: invalidParams, message: "Invalid params" }
            : { code: methodNotFound, message: "Not available here" },
        });
      } else requester.receive(data);
      return;
    }
    const { id } = request.data;
    handle(request.data).then(
      (result) => {
        post(
          result === undefined
            ? { id, error: { code: methodNotFound, message: "Not available here" } }
            : { id, result },
        );
      },
      () => {
        post({ id, error: { code: internalError, message: "The request failed" } });
      },
    );
  };

  const connection = new AbortController();
  channel.onMessage(receive, connection.signal);
  const stopSettling = () => {
    clearTimeout(settling);
    settling = undefined;
  };
  channel.onLoad(() => {
    stopSettling();
    if (signInLoadDue) {
      signInLoadDue = false;
      return;
    }
    settling = setTimeout(() => {
      settling = undefined;
      pageEvent({ type: "settled" });
    }, messagesAfterLoad.total("milliseconds"));
  }, connection.signal);
  connection.signal.addEventListener("abort", stopSettling);
  return {
    send: (message: ParentCommentsMessage) => {
      post(message);
    },
    goToHash: (hash: string) => {
      post({ method: pageHashMethod, params: { hash } });
    },
    /** While signing in, the frame shows the content host's own document, whose one `load` isn't a page's. */
    setSigningIn: (signingIn: boolean) => {
      signInLoadDue = signingIn && settling === undefined;
      if (signingIn) stopSettling();
    },
    /** A page that hasn't loaded yet gets the context when it initializes. */
    setHostContext: (context: PageHostContext) => {
      if (JSON.stringify(context) === JSON.stringify(currentContext)) return;
      currentContext = context;
      post({ method: "ui/notifications/host-context-changed", params: context });
    },
    teardown: async (timeout: Temporal.Duration) => {
      if (!initialized) return;
      await requester
        .request("ui/resource-teardown", {}, AbortSignal.timeout(timeout.total("milliseconds")))
        .catch(() => undefined);
    },
    /**
     * Whether the page would let a newer version replace it now. Pages without the runtime, and
     * pages that don't answer in time, can't say no.
     */
    canLeave: async () => {
      if (!initialized) return true;
      const answer = await requester
        .request(canLeaveMethod, {}, AbortSignal.timeout(canLeaveTimeout.total("milliseconds")))
        .catch(() => undefined);
      return canLeaveResultSchema.safeParse(answer).data?.leave ?? true;
    },
    disconnect: () => {
      connection.abort();
    },
  };
};

export type RuntimeHost = ReturnType<typeof connectRuntimeHost>;
