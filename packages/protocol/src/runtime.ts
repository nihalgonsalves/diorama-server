/**
 * What diorama pages and their parent (the shell or an MCP Apps view) say to each other: a
 * subset of the MCP Apps protocol, so the view can forward calls to its own host.
 */
import * as z from "zod/mini";

import { commentLimits } from "./comment-limits.ts";
import { pageHashSchema, returnPathSchema } from "./shell.ts";
import { currentVersionSchema } from "./versions-api.ts";

export const runtimeProtocolVersion = "2026-01-26";

/** On the runtime's script tag: the only origin the runtime posts to. */
export const parentOriginAttribute = "data-parent-origin";

/** Lowest first, so the host's variables replace the theme's, and every style of the page's own outranks both. */
export const pageStyleLayers = { theme: "diorama-theme", host: "diorama-host" } as const;
export const pageStyleLayerOrder = `@layer ${pageStyleLayers.theme}, ${pageStyleLayers.host};`;

const requestId = z.union([z.string().check(z.maxLength(64)), z.int()]);

const textContent = z
  .array(
    z.object({
      type: z.literal("text"),
      text: z.string().check(z.minLength(1), z.maxLength(20_000)),
    }),
  )
  .check(z.minLength(1), z.maxLength(16));

/** Files travel to the chat inside messages, as base64 if they aren't text. */
export const downloadLimits = {
  maxBytes: 8 * 1024 * 1024,
  maxNameLength: 255,
  maxTypeLength: 255,
} as const;

export const downloadUriPrefix = "file:///";

const downloadResource = z.object({
  uri: z.string().check(z.startsWith(downloadUriPrefix), z.maxLength(4_096)),
  mimeType: z.optional(z.string().check(z.maxLength(downloadLimits.maxTypeLength))),
});

const downloadContents = z.tuple([
  z.object({
    type: z.literal("resource"),
    resource: z.union([
      z.extend(downloadResource, {
        text: z.string().check(z.maxLength(downloadLimits.maxBytes)),
      }),
      z.extend(downloadResource, {
        blob: z.base64().check(z.maxLength(Math.ceil(downloadLimits.maxBytes / 3) * 4)),
      }),
    ]),
  }),
]);

export type DownloadContents = z.infer<typeof downloadContents>;

export const refusableResultSchema = z.object({ isError: z.optional(z.boolean()) });

const request = <Method extends string, Params extends z.ZodMiniType>(
  method: Method,
  params: Params,
) => z.object({ jsonrpc: z.literal("2.0"), id: requestId, method: z.literal(method), params });

export const pageRequestSchema = z.discriminatedUnion("method", [
  request("ui/initialize", z.optional(z.unknown())),
  request("ui/open-link", z.object({ url: z.url({ protocol: /^https?$/ }) })),
  request("ui/message", z.object({ role: z.literal("user"), content: textContent })),
  request("ui/update-model-context", z.object({ content: textContent })),
  request("ui/download-file", z.object({ contents: downloadContents })),
]);

export type PageRequest = z.infer<typeof pageRequestSchema>;

/** Any request, so one `pageRequestSchema` refuses still gets an answer. */
export const anyRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: requestId,
  method: z.string(),
});

export const teardownRequestSchema = request("ui/resource-teardown", z.object({}));

/**
 * Outside the MCP Apps methods: whether the page would let a newer version replace it now, as its
 * `beforeunload` handlers say.
 */
export const canLeaveMethod = "diorama/page/can-leave";

export const canLeaveRequestSchema = request(canLeaveMethod, z.object({}));

export const canLeaveResultSchema = z.object({ leave: z.boolean() });

const dimension = z.number().check(z.gte(0), z.lte(100_000));

export const pageNotificationSchema = z.discriminatedUnion("method", [
  z.object({
    jsonrpc: z.literal("2.0"),
    method: z.literal("ui/notifications/initialized"),
    params: z.optional(z.unknown()),
  }),
  z.object({
    jsonrpc: z.literal("2.0"),
    method: z.literal("ui/notifications/size-changed"),
    params: z.object({ width: z.optional(dimension), height: dimension }),
  }),
]);

/** Each document's own, so a hide that arrives late isn't taken for the next page's. */
const pageId = z.optional(z.string().check(z.maxLength(64)));

export const pageHideSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.literal("diorama/page/hide"),
  params: z.optional(z.object({ page: pageId })),
});

export const pageHashMethod = "diorama/page/hash";

/** Outside the MCP Apps methods. The page says that its hash changed, or its parent asks it to change. */
export const pageHashNotificationSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.literal(pageHashMethod),
  params: z.object({ hash: pageHashSchema }),
});

/** Outside the MCP Apps methods: which page of the diorama is showing, as the page itself says. */
export const pageNavigationNotificationSchema = z.discriminatedUnion("method", [
  z.object({
    jsonrpc: z.literal("2.0"),
    method: z.literal("diorama/page/ready"),
    params: z.object({ path: returnPathSchema, hash: z.optional(pageHashSchema), page: pageId }),
  }),
  pageHideSchema,
  pageHashNotificationSchema,
]);

export const pageErrorMethod = "diorama/page/error";

export const pageErrorLimits = { maxLength: 500, maxErrors: 5 } as const;

/** Outside the MCP Apps methods. It can come before its page's ready, from a script in the head. */
export const pageErrorNotificationSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.literal(pageErrorMethod),
  params: z.object({
    page: z.string().check(z.maxLength(64)),
    message: z.string().check(z.maxLength(pageErrorLimits.maxLength)),
  }),
});

export type PageError = z.infer<typeof pageErrorNotificationSchema>["params"];

const capabilityFlag = z.optional(z.object({}));

export const themeSchema = z.enum(["light", "dark"]);

export type Theme = z.infer<typeof themeSchema>;

/** The host's `styles`, as MCP Apps hosts send them; pages' own declarations take precedence. */
export const pageStylesSchema = z.object({
  variables: z.optional(
    z.record(
      z.string().check(z.regex(/^--[a-z0-9-]{1,64}$/)),
      z.string().check(z.maxLength(2_000)),
    ),
  ),
  css: z.optional(z.object({ fonts: z.optional(z.string().check(z.maxLength(64_000))) })),
});

export type PageStyles = z.infer<typeof pageStylesSchema>;

export const pageHostContextSchema = z.object({
  theme: z.optional(themeSchema),
  styles: z.optional(pageStylesSchema),
});

export type PageHostContext = z.infer<typeof pageHostContextSchema>;

export const initializeResultSchema = z.object({
  protocolVersion: z.string(),
  hostCapabilities: z.object({
    openLinks: capabilityFlag,
    message: capabilityFlag,
    updateModelContext: capabilityFlag,
    downloadFile: capabilityFlag,
    /** Outside MCP Apps: the page saves files itself, so they come from its own host. */
    pageDownloads: capabilityFlag,
  }),
  hostContext: z.optional(pageHostContextSchema),
});

export type RuntimeCapabilities = z.infer<typeof initializeResultSchema>["hostCapabilities"];

const responseSchema = z.union([
  // `result` may be absent, so a request (which has a method) must not pass as a response.
  z.object({
    jsonrpc: z.literal("2.0"),
    id: requestId,
    method: z.optional(z.never()),
    result: z.unknown(),
  }),
  z.object({
    jsonrpc: z.literal("2.0"),
    id: requestId,
    error: z.object({ code: z.int(), message: z.string() }),
  }),
]);

export const methodNotFound = -32_601;
export const invalidParams = -32_602;
export const internalError = -32_603;

export const createRequester = (post: (message: object) => void) => {
  const pending = new Map<
    number,
    { resolve: (result: unknown) => void; reject: (reason: unknown) => void }
  >();
  let nextId = 1;

  return {
    request: async (method: string, params: object, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      const id = nextId++;
      const { promise, resolve, reject } = Promise.withResolvers<unknown>();
      pending.set(id, { resolve, reject });
      signal?.addEventListener(
        "abort",
        () => {
          reject(signal.reason);
        },
        { once: true },
      );
      post({ id, method, params });
      try {
        return await promise;
      } finally {
        pending.delete(id);
      }
    },
    receive: (data: unknown) => {
      if (pending.size === 0) return false;
      const response = responseSchema.safeParse(data);
      if (!response.success || typeof response.data.id !== "number") return false;
      const waiting = pending.get(response.data.id);
      if (!waiting) return false;
      if ("error" in response.data) waiting.reject(new Error(response.data.error.message));
      else waiting.resolve(response.data.result);
      return true;
    },
  };
};

/** Comment messages, outside the MCP Apps methods: the parent handles them and never forwards them. */
const rectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export type Rect = z.infer<typeof rectSchema>;

const notification = <Method extends string, Params extends z.ZodMiniType>(
  method: Method,
  params: Params,
) => z.object({ jsonrpc: z.literal("2.0"), method: z.literal(method), params });

export const maxMarkers = 500;

/** Parsed by the parent; `anchor` is checked against the anchor schema there, which adds its page. */
export const pageCommentsNotificationSchema = z.discriminatedUnion("method", [
  notification("diorama/comments/picked", z.object({ anchor: z.unknown(), rect: rectSchema })),
  notification("diorama/comments/cancelled", z.optional(z.unknown())),
  notification(
    "diorama/comments/highlighted",
    z.object({ label: z.string().check(z.maxLength(commentLimits.maxLabelLength)) }),
  ),
  notification(
    "diorama/comments/grouped",
    z.object({
      change: z.enum(["added", "removed", "full"]),
      labels: z
        .array(z.string().check(z.maxLength(commentLimits.maxLabelLength)))
        .check(z.maxLength(commentLimits.maxGroupParts)),
      count: z.int(),
    }),
  ),
  notification(
    "diorama/comments/positions",
    z.object({
      target: z.nullable(rectSchema),
      markers: z
        .array(
          z.object({
            id: z.string(),
            rect: z.nullable(rectSchema),
            wholeRect: z.optional(rectSchema),
            // Found by an approximate match, or only by a selector whose text changed. A group is
            // approximate when any part is, or is missing.
            approximate: z.boolean(),
            found: z.optional(z.int()),
          }),
        )
        .check(z.maxLength(maxMarkers)),
    }),
  ),
]);

export type PageCommentsNotification = z.infer<typeof pageCommentsNotificationSchema>;

const markerTargetSchema = z.object({
  kind: z.enum(["element", "text"]),
  selector: z.optional(z.string()),
  quote: z.optional(z.object({ exact: z.string(), prefix: z.string(), suffix: z.string() })),
  position: z.optional(z.object({ start: z.number(), end: z.number() })),
});

export type MarkerTarget = z.infer<typeof markerTargetSchema>;

const markerAnchorSchema = z.union([
  markerTargetSchema,
  z.object({
    kind: z.literal("group"),
    parts: z.array(markerTargetSchema).check(z.maxLength(commentLimits.maxGroupParts)),
  }),
]);

export type MarkerAnchor = z.infer<typeof markerAnchorSchema>;

const pickingMoveSchema = z.enum(["next", "previous", "outer", "inner"]);

export type PickingMove = z.infer<typeof pickingMoveSchema>;

export const arrowKeyMoves: Partial<Record<string, PickingMove>> = {
  ArrowDown: "next",
  ArrowUp: "previous",
  ArrowLeft: "outer",
  ArrowRight: "inner",
};

/**
 * Cmd or Ctrl, held to add targets to a group. Either works everywhere, since user agents don't
 * always say which platform they're on.
 */
export const withGroupModifier = (event: { metaKey: boolean; ctrlKey: boolean }) =>
  event.metaKey || event.ctrlKey;

export const releasesGroupModifier = (event: { key: string; metaKey: boolean; ctrlKey: boolean }) =>
  (event.key === "Meta" || event.key === "Control") && !withGroupModifier(event);

const choiceSchema = z.enum(["finish", "toggle", "release", "clear"]);

export const parentCommentsNotificationSchema = z.discriminatedUnion("method", [
  // With `keyboard`, the page outlines a first target itself.
  notification(
    "diorama/comments/pick",
    z.object({ active: z.boolean(), keyboard: z.optional(z.boolean()) }),
  ),
  // Focus stays in the parent, which passes on the keys that move the outline and pick.
  notification("diorama/comments/move", z.object({ to: pickingMoveSchema })),
  notification("diorama/comments/choose", z.object({ choice: choiceSchema })),
  notification(
    "diorama/comments/markers",
    z.object({
      markers: z
        .array(z.object({ id: z.string(), anchor: markerAnchorSchema }))
        .check(z.maxLength(maxMarkers)),
    }),
  ),
  notification("diorama/comments/reveal", z.object({ id: z.string() })),
  notification("diorama/comments/highlight", z.nullable(z.object({ id: z.string() }))),
]);

/**
 * Outside the MCP Apps methods: the parent asks the page to say which version is its diorama's
 * current one, now and as new ones are published, which the page hears from its own host.
 */
export const watchVersionsMethod = "diorama/page/watch-versions";

export const watchVersionsNotificationSchema = notification(watchVersionsMethod, z.object({}));

export const currentVersionMethod = "diorama/page/current-version";

export const currentVersionNotificationSchema = notification(
  currentVersionMethod,
  currentVersionSchema,
);

export const accessEndedMethod = "diorama/page/access-ended";

export const accessEndedNotificationSchema = notification(accessEndedMethod, z.object({}));

export const hostContextChangedSchema = notification(
  "ui/notifications/host-context-changed",
  pageHostContextSchema,
);

export type ParentCommentsNotification = z.infer<typeof parentCommentsNotificationSchema>;

export type ParentCommentsMessage = ParentCommentsNotification extends infer Message
  ? Message extends unknown
    ? Omit<Message, "jsonrpc">
    : never
  : never;
