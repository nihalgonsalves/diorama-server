import {
  accessEndedNotificationSchema,
  type PageHostContext,
} from "@diorama-server/protocol/runtime";

import { frameDioramaHost, type MintBootstrap } from "./framing.ts";
import type { PageChannel } from "./page-channel.ts";
import { keptPathOf, type PageState } from "./page-state.ts";
import {
  connectRuntimeHost,
  type PageComments,
  type RuntimeHandlers,
  type RuntimeHost,
} from "./runtime-host.ts";

const accessCheckGap = Temporal.Duration.from({ seconds: 2 });

export type HostAccess = "live" | "session-ended" | "unknown";

export const connectPage = ({
  channel,
  beginUrl,
  mint,
  handlers,
  hostContext,
  comments,
  onSignedInLoad,
  onCookiesRefused,
  onMintFailed,
  checkHostAccess,
  onReloadHeld,
  signal,
}: {
  channel: PageChannel;
  beginUrl: string;
  mint: MintBootstrap;
  handlers: Omit<RuntimeHandlers, "comments">;
  hostContext?: PageHostContext;
  comments: PageComments & {
    connect: (send: RuntimeHost["send"], signal: AbortSignal) => void;
  };
  onSignedInLoad: () => void;
  onCookiesRefused: () => void;
  onMintFailed: (error: unknown) => void;
  checkHostAccess: () => Promise<HostAccess>;
  onReloadHeld: (reload: () => void) => void;
  signal: AbortSignal;
}) => {
  let shownPage: PageState | undefined;
  let shownHash = "";
  const runtime = connectRuntimeHost({
    channel,
    handlers: {
      ...handlers,
      comments,
      pageChanged: (page) => {
        shownPage = page;
        handlers.pageChanged?.(page);
      },
      hashChanged: (hash) => {
        shownHash = hash;
        handlers.hashChanged?.(hash);
      },
    },
    ...(hostContext && { hostContext }),
  });
  signal.addEventListener("abort", runtime.disconnect);
  comments.connect(runtime.send, signal);

  const reportNextLoad = () => {
    const once = new AbortController();
    channel.onLoad(
      () => {
        once.abort();
        onSignedInLoad();
      },
      AbortSignal.any([signal, once.signal]),
    );
  };

  const framing = frameDioramaHost({
    channel,
    beginUrl,
    signal,
    mint: async (bindingHash, path) => {
      const url = await mint(bindingHash, path);
      if (url !== undefined) reportNextLoad();
      return url;
    },
    onSigningIn: runtime.setSigningIn,
    onCookiesRefused,
    onMintFailed: (error) => {
      if (signal.aborted) return;
      console.error(error);
      onMintFailed(error);
    },
  });
  const reloadUnlessHeld = async () => {
    const endedPage = shownPage;
    const hostAccess = await checkHostAccess();
    if (hostAccess === "session-ended") return;
    const mayReload = hostAccess === "live" && (await runtime.canLeave());
    if (signal.aborted || shownPage !== endedPage) return;
    const reload = () => {
      framing.start(endedPage && keptPathOf(endedPage), shownHash);
    };
    if (mayReload) reload();
    else onReloadHeld(reload);
  };
  let checkedAt = -Infinity;
  channel.onMessage((data) => {
    if (!accessEndedNotificationSchema.safeParse(data).success) return;
    // The page's scripts could send this in a loop.
    if (performance.now() - checkedAt < accessCheckGap.total("milliseconds")) return;
    checkedAt = performance.now();
    reloadUnlessHeld().catch(console.error);
  }, signal);
  return { runtime, framing };
};
