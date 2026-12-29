import type { ContentHostMessage } from "@diorama-server/protocol/content-host";
import type { FrameAncestors } from "@diorama-server/protocol/frame-ancestors";
import { scriptJson } from "@diorama-server/protocol/shell";
import type { Context } from "hono";

/**
 * A page whose only job is to tell the framing shell or view something. With `onlyUnder`, it says
 * it only where the browser reports exactly those ancestors, which no page can fake.
 */
export const messagePage = (
  c: Context,
  message: ContentHostMessage,
  targetOrigin: string,
  status: 200 | 401,
  onlyUnder?: FrameAncestors,
) => {
  c.header("cache-control", "no-store");
  const post = `parent.postMessage(${scriptJson(message)}, ${scriptJson(targetOrigin)});`;
  const script =
    onlyUnder === undefined
      ? post
      : `const expected = ${scriptJson(onlyUnder)}; const actual = location.ancestorOrigins; if (actual && actual.length === expected.length && expected.every((origin, i) => actual[i] === origin)) ${post}`;
  return c.html(`<!doctype html><meta charset="utf-8"><script>${script}</script>`, status);
};
