import type { PageSources } from "@diorama-server/core/config/page-sources";
import { pageSandbox } from "@diorama-server/protocol/frame";
import type { FrameAncestors } from "@diorama-server/protocol/frame-ancestors";

export const frameAncestorsDirective = (
  ancestors: FrameAncestors | "*" | undefined,
  { framesItself = false }: { framesItself?: boolean } = {},
) => {
  const sources = [
    ...(framesItself ? ["'self'"] : []),
    ...(ancestors === "*"
      ? ["*"]
      : (ancestors ?? []).map((origin) => (origin === "file://" ? "file:" : origin))),
  ];
  return `frame-ancestors ${sources.length === 0 ? "'none'" : sources.join(" ")}`;
};

const directive = (name: string, ...sources: readonly string[]) => [name, ...sources].join(" ");

const policy = (...directives: string[]) => directives.join("; ");

/**
 * For answers that show nothing of a diorama. A page can frame or open any address of its own
 * origin, so one with a weaker policy than the page's would let the page's scripts escape theirs.
 */
export const lockedDownPolicy = (ancestors?: FrameAncestors | "*") =>
  policy("default-src 'none'", "sandbox", frameAncestorsDirective(ancestors));

/** For our own pages that post one message or redirect. Their inline script needs its origin. */
export const messagePagePolicy = (ancestors: FrameAncestors | "*" | undefined) =>
  policy(
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "sandbox allow-scripts allow-same-origin",
    frameAncestorsDirective(ancestors),
  );

/**
 * Inline scripts stay allowed, so script sources don't limit what an author runs, and eval adds
 * nothing to that. What the policy stops is a page sending what it reads to other hosts.
 */
export const dioramaPagePolicy = ({
  pageSources: sources,
  viewFontOrigins,
}: {
  pageSources: PageSources;
  viewFontOrigins: string[];
}) => {
  const fixed = [
    directive("default-src", "'none'"),
    directive(
      "script-src",
      "'self'",
      "'unsafe-inline'",
      "'unsafe-eval'",
      "'wasm-unsafe-eval'",
      ...sources.script,
    ),
    directive("style-src", "'self'", "'unsafe-inline'", ...sources.style),
    directive("font-src", "'self'", "data:", ...sources.font, ...viewFontOrigins),
    directive("img-src", "'self'", "data:", "blob:", ...sources.media),
    directive("media-src", "'self'", "data:", "blob:", ...sources.media),
    directive("connect-src", "'self'", ...sources.connect),
    directive("worker-src", "'self'", "blob:"),
    directive("frame-src", "'self'"),
    directive("manifest-src", "'self'"),
    directive("base-uri", "'none'"),
    directive("form-action", "'self'"),
    directive("sandbox", pageSandbox("allow-same-origin")),
  ].join("; ");
  return (ancestors: FrameAncestors | undefined) =>
    policy(fixed, frameAncestorsDirective(ancestors, { framesItself: true }));
};

/**
 * A proxy's own responses, such as error pages, lack our policy, so a page could run scripts in
 * one that it frames. The embedder policy makes browsers refuse such frames. Chromium still loads
 * them in `<iframe credentialless>`, where the isolation policy keeps the page's scripts out.
 */
export const containmentHeaders = {
  "cross-origin-embedder-policy": "require-corp",
  "document-isolation-policy": "isolate-and-require-corp",
  // Only for WebRTC, which no CSP directive stops.
  "connection-allowlist": '("*://*:*/*");webrtc=block;redirects=allow',
};
