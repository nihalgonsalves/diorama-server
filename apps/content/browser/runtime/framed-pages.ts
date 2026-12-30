import type { PageHostContext } from "@diorama-server/protocol/runtime";
import type { DioramaRuntime } from "@diorama-server/protocol/runtime-api";

/** What pages of one diorama that frame each other ask of one another. */
export type FramingPeer = {
  runtime: DioramaRuntime;
  hostContext: () => PageHostContext;
  applyHostContext: (context: PageHostContext) => void;
  allowsLeaving: () => boolean;
  teardown: () => Promise<void>;
  /** Missing from pages opened before the runtime had it. */
  accessEnded?: () => void;
};

const peerKey: unique symbol = Symbol.for("diorama.framing-peer.v1");

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- only interfaces merge
  interface Window {
    [peerKey]?: FramingPeer;
  }
}

const peerIn = (candidate: Window) => {
  try {
    return candidate.location.origin === window.location.origin ? candidate[peerKey] : undefined;
  } catch {
    // Reading another origin's location throws.
    return undefined;
  }
};

export const framingPeer = () => (window.parent === window ? undefined : peerIn(window.parent));

export const framedPeers = () =>
  Array.from({ length: window.length }, (_, index) => window[index])
    .map((framed) => framed && peerIn(framed))
    .filter((peer) => peer !== undefined);

export const offerAsPeer = (peer: FramingPeer) => {
  Object.defineProperty(window, peerKey, { value: peer });
};
