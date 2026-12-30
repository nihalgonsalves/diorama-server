import type { TypeId } from "@diorama-server/core/type-ids";
import { pageFrameAllow } from "@diorama-server/protocol/frame";
import { frameAncestorsSchema } from "@diorama-server/protocol/frame-ancestors";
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

import type { Notice } from "./notice.tsx";
import { createPageHandlers, type PageEvents } from "./page-handlers.ts";
import { versionsQuery } from "./versions-query.ts";

const viewTool = "get_diorama_view";

/** Who may frame pages shown here: this view, then everything above it, if the browser says. */
const viewAncestors =
  "ancestorOrigins" in window.location
    ? frameAncestorsSchema.safeParse([window.location.origin, ...window.location.ancestorOrigins])
        .data
    : undefined;

const cantBeShown =
  "This can't be shown: it may have been deleted, or you may no longer have access.";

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
  const cantShowInline = (problem: string) => {
    fail({ message: "This can't be shown inside this chat.", offerBrowser: true, problem });
  };

  // The page comes from a tool call: hosts that don't proxy them can't show it.
  const capabilities = store.get(hostCapabilitiesAtom);
  if (!capabilities?.serverTools) {
    cantShowInline("serverTools isn't among its capabilities");
    return;
  }
  if (viewAncestors === undefined) {
    cantShowInline(
      "ancestorOrigins" in window.location
        ? `unsupported frame origins: ${[window.location.origin, ...window.location.ancestorOrigins].join(" ← ")}`
        : "the browser doesn't report the pages above the view",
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
    cantShowInline(
      `calling ${viewTool} failed (${error instanceof Error ? error.message : String(error)})`,
    );
    return;
  }
  if (stale()) return;
  if (called.isError === true) {
    fail({
      message: cantBeShown,
      problem: `${viewTool} answered with an error (${textIn(called)})`,
    });
    return;
  }
  const view = dioramaViewSchema.safeParse(called.structuredContent);
  if (!view.success) {
    cantShowInline(
      called.structuredContent === undefined
        ? `the answer from ${viewTool} reached the view without structuredContent or a JSON copy of it, only ${Object.keys(called).join(", ")}`
        : `structuredContent from ${viewTool} was changed on its way to the view (${z.prettifyError(view.error)})`,
    );
    return;
  }
  const { role, versions, version_number: number } = view.data;
  events.listed({ number, newest: versions[0] });
  queryClient.setQueryData(versionsQuery(id).queryKey, { role, versions });
  const { frame_url: frameUrl, begin_url: beginUrl } = view.data;
  const frameOrigin = new URL(frameUrl).origin;
  const frameDomains = capabilities.sandbox?.csp?.frameDomains;
  if (frameDomains?.includes(frameOrigin) === false) {
    cantShowInline(
      `it doesn't let the view frame ${frameOrigin}, only ${frameDomains.join(", ") || "nothing"}`,
    );
    return;
  }
  showTimeout.start(() => {
    events.failed({
      message: "This diorama's page hasn't shown up.",
      offerBrowser: true,
      problem: `framed through ${frameOrigin}; view ${viewAncestors.join(" ← ")}`,
    });
  });

  const connecting = connectThroughFrame(frame, frameOrigin, signal);
  frame.allow = pageFrameAllow(frameOrigin);
  frame.src = frameUrl;
  const channel = await connecting;
  if (stale()) return;
  if (!channel) {
    cantShowInline(
      `the page at ${frameOrigin} didn't answer the view at ${window.location.origin}`,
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
        await callTool("bootstrap_diorama_view", {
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
      fail({
        message:
          "This page couldn't be signed in here: the browser may block cookies in embedded pages.",
        offerBrowser: true,
      });
    },
    onMintFailed: () => {
      fail({ message: cantBeShown });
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
  const { events, signal } = options;
  const showTimeout = createPageShowTimeout(signal);
  const fail = (notice: Notice) => {
    showTimeout.cancel();
    events.failed(notice);
  };
  loadAndConnect({ ...options, showTimeout, fail }).catch((error: unknown) => {
    if (signal.aborted) return;
    console.error(error);
    fail({ message: "This page couldn't be loaded." });
  });
};
