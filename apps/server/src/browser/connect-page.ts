import type { PageHostContext } from "@diorama-server/protocol/runtime";

import { frameDioramaHost, type MintBootstrap } from "./framing.ts";
import type { PageChannel } from "./page-channel.ts";
import {
  connectRuntimeHost,
  type PageComments,
  type RuntimeHandlers,
  type RuntimeHost,
} from "./runtime-host.ts";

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
  onMintFailed: () => void;
  signal: AbortSignal;
}) => {
  const runtime = connectRuntimeHost({
    channel,
    handlers: { ...handlers, comments },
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
      onMintFailed();
    },
  });
  return { runtime, framing };
};
