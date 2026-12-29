import * as z from "zod/mini";

import { pageHideSchema } from "./runtime.ts";

export const frameAncestorParam = "ancestor";

const colorSchemeSchema = z.enum(["light", "dark"]);
export type ColorScheme = z.infer<typeof colorSchemeSchema>;

export const pageSandbox = (...tokens: string[]) =>
  [
    "allow-scripts",
    "allow-forms",
    "allow-modals",
    "allow-popups",
    "allow-pointer-lock",
    "allow-downloads",
    ...tokens,
  ].join(" ");

export const framedPageSandbox = pageSandbox("allow-same-origin");

/** Each frame between a page and the top delegates these, as far as its own frame allows. */
export const pageFrameAllow = (origin: string) =>
  ["clipboard-write", "fullscreen"].map((feature) => `${feature} ${origin}`).join("; ");

/**
 * Whether a message came from the page in `frame`. A page's hide, posted as it's left, arrives with
 * no `source` in Chromium and Firefox, so a hide without one is taken by its origin, which only that
 * version's pages have. Opaque origins can't tell pages apart, so they need the source.
 */
export const isFromFrame = (
  event: { source: unknown; origin: string; data: unknown },
  frameWindow: unknown,
  origin: string,
) =>
  event.origin === origin &&
  (event.source === frameWindow ||
    (event.source === null && origin !== "null" && pageHideSchema.safeParse(event.data).success));

export const frameConnectSchema = z.object({ type: z.literal("dioramas:frame-connect") });

export const toFrameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("navigate"), url: z.url({ protocol: /^https$/ }) }),
  z.object({ type: z.literal("post"), data: z.unknown() }),
  // A frame whose scheme differs from its parent's gets an opaque backdrop: white in dark chats.
  z.object({ type: z.literal("color-scheme"), scheme: colorSchemeSchema }),
]);

export const fromFrameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), data: z.unknown() }),
  z.object({ type: z.literal("load") }),
  // A page its ancestors may not frame still fires `load`, with the browser's error page in it.
  z.object({ type: z.literal("connected") }),
]);

export type FrameConnect = z.infer<typeof frameConnectSchema>;
export type ToFrame = z.infer<typeof toFrameSchema>;
export type FromFrame = z.infer<typeof fromFrameSchema>;
