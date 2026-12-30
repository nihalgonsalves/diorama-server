import { beginNonceParam, contentHostMessageSchema } from "@diorama-server/protocol/content-host";

import type { PageChannel } from "./page-channel.ts";

/** Minting new grants shouldn't loop on a browser that drops cookies, but may recur as grants expire. */
const maxGrantAttempts = 3;
const grantAttemptWindow = Temporal.Duration.from({ minutes: 1 });

export type MintBootstrap = (
  bindingHash: string,
  path: string | undefined,
) => Promise<string | undefined>;

const pageShowTimeout = Temporal.Duration.from({ seconds: 15 });

export const createPageShowTimeout = (signal: AbortSignal) => {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timeout);
  };
  signal.addEventListener("abort", cancel);
  return {
    start: (onTimeout: () => void) => {
      timeout = setTimeout(onTimeout, pageShowTimeout.total("milliseconds"));
    },
    cancel,
  };
};

export const frameDioramaHost = ({
  channel,
  beginUrl,
  mint,
  onSigningIn,
  onCookiesRefused,
  onMintFailed,
  signal = new AbortController().signal,
}: {
  channel: PageChannel;
  beginUrl: string;
  mint: MintBootstrap;
  onSigningIn: (signingIn: boolean) => void;
  onCookiesRefused: () => void;
  onMintFailed: (error: unknown) => void;
  signal?: AbortSignal;
}) => {
  let path: string | undefined;
  let hash = "";
  let attempts: number[] = [];
  /** Only the binding echoing the latest `begin`'s nonce is minted, once. */
  let beginNonce: string | undefined;

  const begin = () => {
    const now = performance.now();
    attempts = [
      ...attempts.filter((at) => now - at < grantAttemptWindow.total("milliseconds")),
      now,
    ];
    if (attempts.length > maxGrantAttempts) {
      onCookiesRefused();
      return;
    }
    beginNonce = crypto.randomUUID();
    const url = new URL(beginUrl);
    url.searchParams.set(beginNonceParam, beginNonce);
    channel.replace(url.href);
  };

  const bootstrap = async (bindingHash: string) => {
    onSigningIn(true);
    try {
      const url = await mint(bindingHash, path);
      if (url !== undefined && !signal.aborted) {
        // Browsers keep the hash over the bootstrap's redirects, and servers never see it.
        channel.replace(`${url}${hash}`);
      }
    } finally {
      onSigningIn(false);
    }
  };

  channel.onMessage((data) => {
    const message = contentHostMessageSchema.safeParse(data);
    if (!message.success) return;
    if (message.data.type === "dioramas:binding") {
      if (message.data.nonce !== beginNonce) return;
      beginNonce = undefined;
      bootstrap(message.data.binding).catch(onMintFailed);
    } else {
      path = message.data.path;
      hash = "";
      begin();
    }
  }, signal);

  return {
    start: (startPath: string | undefined, startHash: string) => {
      path = startPath;
      hash = startHash;
      begin();
    },
    showEntryPage: () => {
      (channel.navigate ?? channel.replace)(new URL("/", beginUrl).href);
    },
  };
};

export type PageFraming = ReturnType<typeof frameDioramaHost>;
