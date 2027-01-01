import type { ViewErrorCode } from "@diorama-server/core/feedback/feedback-store";
import type { TypeId } from "@diorama-server/core/type-ids";
import { pageFrameAllow } from "@diorama-server/protocol/frame";
import { frameAncestorsSchema } from "@diorama-server/protocol/frame-ancestors";
import { isORPCErrorJson, ORPCError } from "@orpc/client";
import type { QueryClient } from "@tanstack/react-query";
import type { createStore } from "jotai";
import { z } from "zod";

import {
  dioramaBootstrapSchema,
  dioramaViewSchema,
  type VersionEntry,
} from "../../../shared/diorama-tools.ts";
import type { Comments } from "../../comments/comments.ts";
import { connectPage } from "../../connect-page.ts";
import { createPageShowTimeout, type PageFraming } from "../../framing.ts";
import { connectThroughFrame, type PageChannel } from "../../page-channel.ts";
import type { RuntimeHost } from "../../runtime-host.ts";
import { callServerTool, callTool } from "../app.ts";
import { hostCapabilitiesAtom, pageHostContextAtom, pageRuntimeAtom, themeAtom } from "../state.ts";

import type { FailedNotice, Notice } from "./notice.ts";
import { createPageHandlers, type PageEvents } from "./page-handlers.ts";
import { versionsQuery } from "./versions-query.ts";

const viewTool = "get_diorama_view";

/** Who may frame pages shown here: this view, then everything above it, if the browser says. */
const viewAncestors =
  "ancestorOrigins" in window.location
    ? frameAncestorsSchema.safeParse([window.location.origin, ...window.location.ancestorOrigins])
        .data
    : undefined;

const bootstrapTool = "bootstrap_diorama_view";

const noAccess: Notice = { type: "no-access" };

const notFoundCode = "NOT_FOUND";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** No error text: it can repeat the path, which the page chose, to the model. */
const mintFailure = (error: unknown): Notice => {
  if (error instanceof ORPCError && error.code === notFoundCode) return noAccess;
  return error instanceof z.ZodError
    ? {
        type: "failed",
        code: "view-result-unusable",
        problem: `the answer from ${bootstrapTool} couldn’t be used`,
      }
    : {
        type: "failed",
        code: "view-call-failed",
        problem: `calling ${bootstrapTool} failed`,
      };
};

const textIn = ({ content }: Awaited<ReturnType<typeof callServerTool>>) =>
  content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(" ") || "no text";

type Store = ReturnType<typeof createStore>;

type DioramaEvents = PageEvents & {
  listed: (list: { number: number; newest: VersionEntry | undefined }) => void;
  connected: (framing: PageFraming) => void;
  reloadHeld: (reload: () => void) => void;
  failed: (notice: Notice) => void;
};

type ShowOptions = {
  frame: HTMLIFrameElement;
  id: TypeId<"dio">;
  versionId: TypeId<"ver">;
  startPath: string | undefined;
  startHash: string;
  appLimit: FailedNotice | undefined;
  store: Store;
  queryClient: QueryClient;
  comments: Comments;
  events: DioramaEvents;
  signal: AbortSignal;
};

const applyColorScheme = (store: Store, channel: PageChannel) => {
  const theme = store.get(themeAtom);
  if (theme) channel.setColorScheme?.(theme);
};

const followHost = (
  store: Store,
  channel: PageChannel,
  runtime: RuntimeHost,
  signal: AbortSignal,
) => {
  store.set(pageRuntimeAtom, runtime);
  const unsubscribe = [
    store.sub(pageHostContextAtom, () => {
      runtime.setHostContext(store.get(pageHostContextAtom));
    }),
    store.sub(themeAtom, () => {
      applyColorScheme(store, channel);
    }),
  ];
  signal.addEventListener("abort", () => {
    for (const stop of unsubscribe) stop();
    if (store.get(pageRuntimeAtom) === runtime) store.set(pageRuntimeAtom, undefined);
  });
};

const loadAndConnect = async ({
  frame,
  id,
  versionId,
  startPath,
  startHash,
  appLimit,
  store,
  queryClient,
  comments,
  events,
  showTimeout,
  fail,
  signal,
}: ShowOptions & {
  showTimeout: ReturnType<typeof createPageShowTimeout>;
  fail: (notice: Notice) => void;
}) => {
  const stale = () => signal.aborted;
  const reveal = () => {
    showTimeout.cancel();
    events.revealed();
  };
  const failWith = (code: ViewErrorCode, problem: string) => {
    fail({ type: "failed", code, problem });
  };

  if (appLimit?.code === "server-tools-missing") return;
  if (viewAncestors === undefined) {
    failWith(
      "frame-origins-unsupported",
      "ancestorOrigins" in window.location
        ? `unsupported frame origins: ${[window.location.origin, ...window.location.ancestorOrigins].join(" ← ")}`
        : "the browser doesn’t report the pages above the view",
    );
    return;
  }
  let called: Awaited<ReturnType<typeof callServerTool>>;
  try {
    called = await callServerTool(
      {
        name: viewTool,
        arguments: { diorama_id: id, version_id: versionId, ancestors: viewAncestors },
      },
      { signal },
    );
  } catch (error) {
    if (stale()) return;
    console.error(error);
    failWith("view-call-failed", `calling ${viewTool} failed (${messageOf(error)})`);
    return;
  }
  if (stale()) return;
  if (called.isError === true) {
    const error = called.structuredContent;
    fail(
      isORPCErrorJson(error) && error.code === notFoundCode
        ? noAccess
        : {
            type: "failed",
            code: "view-call-failed",
            problem: `${viewTool} answered with an error (${textIn(called)})`,
          },
    );
    return;
  }
  const view = dioramaViewSchema.safeParse(called.structuredContent);
  if (!view.success) {
    failWith(
      "view-result-unusable",
      called.structuredContent === undefined
        ? `the answer from ${viewTool} reached the view without structuredContent or a JSON copy of it, only ${Object.keys(called).join(", ")}`
        : `structuredContent from ${viewTool} was changed on its way to the view (${z.prettifyError(view.error)})`,
    );
    return;
  }
  const { role, versions, version_number: number } = view.data;
  events.listed({ number, newest: versions[0] });
  queryClient.setQueryData(versionsQuery(id).queryKey, { role, versions });
  if (appLimit) return;
  const { frame_url: frameUrl, begin_url: beginUrl } = view.data;
  const frameOrigin = new URL(frameUrl).origin;
  const frameDomains = store.get(hostCapabilitiesAtom)?.sandbox?.csp?.frameDomains;
  if (frameDomains?.includes(frameOrigin) === false) {
    failWith(
      "frame-origin-refused",
      `the app doesn’t let the view frame ${frameOrigin}, only ${frameDomains.join(", ")}`,
    );
    return;
  }
  showTimeout.start(() => {
    events.failed({
      type: "failed",
      code: "page-not-shown",
      problem: `the page hasn’t shown up; framed through ${frameOrigin}; view ${viewAncestors.join(" ← ")}`,
    });
  });

  const connecting = connectThroughFrame(frame, frameOrigin, signal);
  frame.allow = pageFrameAllow(frameOrigin);
  frame.src = frameUrl;
  const channel = await connecting;
  if (stale()) return;
  if (!channel) {
    failWith(
      "page-no-answer",
      `the page at ${frameOrigin} didn’t answer the view at ${window.location.origin}`,
    );
    return;
  }
  applyColorScheme(store, channel);

  const { runtime, framing } = connectPage({
    channel,
    beginUrl,
    signal,
    hostContext: store.get(pageHostContextAtom),
    handlers: createPageHandlers({
      id,
      store,
      queryClient,
      events: { ...events, revealed: reveal },
      signal,
    }),
    comments,
    mint: async (bindingHash, path) => {
      const bootstrap = dioramaBootstrapSchema.parse(
        await callTool(bootstrapTool, {
          diorama_id: id,
          version_id: versionId,
          binding_hash: bindingHash,
          ancestors: viewAncestors,
          ...(path === undefined ? {} : { path }),
        }),
      );
      return bootstrap.bootstrap_url;
    },
    onSignedInLoad: reveal,
    onCookiesRefused: () => {
      failWith(
        "cookies-refused",
        "the page kept asking to sign in: the browser may block cookies in embedded pages",
      );
    },
    onMintFailed: (error) => {
      fail(mintFailure(error));
    },
    checkHostAccess: async () =>
      queryClient.query({ ...versionsQuery(id), staleTime: 0 }).then(
        () => "live",
        () => "unknown",
      ),
    onReloadHeld: events.reloadHeld,
  });
  followHost(store, channel, runtime, signal);
  events.connected(framing);
  framing.start(startPath, startHash);
  comments.refresh().catch(console.error);
};

export const showDiorama = (options: ShowOptions) => {
  const { appLimit, events, signal } = options;
  const showTimeout = createPageShowTimeout(signal);
  const fail = (notice: Notice) => {
    showTimeout.cancel();
    // A limit of the app stays on screen. Only a lack of access replaces it.
    if (!appLimit || notice.type === "no-access") events.failed(notice);
  };
  loadAndConnect({ ...options, showTimeout, fail }).catch((error: unknown) => {
    if (signal.aborted) return;
    console.error(error);
    fail({
      type: "failed",
      code: "page-load-failed",
      problem: `loading the page failed (${messageOf(error)})`,
    });
  });
};
