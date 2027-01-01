import type { createStore } from "jotai";

import { hostCapabilitiesAtom, hostVersionAtom } from "../state.ts";

import { connectorMayHelp } from "./connector-hint.ts";
import type { FailedNotice } from "./notice.ts";

export const appLimitIn = (store: ReturnType<typeof createStore>): FailedNotice | undefined => {
  const capabilities = store.get(hostCapabilitiesAtom);
  if (!capabilities?.serverTools) {
    return {
      type: "failed",
      code: "server-tools-missing",
      limitOfApp: true,
      problem: "serverTools isn’t among the app’s capabilities",
    };
  }
  if (capabilities.sandbox?.csp?.frameDomains?.length === 0) {
    return {
      type: "failed",
      code: "frame-origin-refused",
      limitOfApp: true,
      connectorMayHelp: connectorMayHelp(store.get(hostVersionAtom)),
      problem: "the app doesn’t let the view frame any address",
    };
  }
  return undefined;
};
