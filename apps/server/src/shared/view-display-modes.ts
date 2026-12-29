import type { McpUiDisplayMode } from "@modelcontextprotocol/ext-apps";

export const viewDisplayModes = [
  "inline",
  "fullscreen",
] as const satisfies readonly McpUiDisplayMode[];

export type ViewDisplayMode = (typeof viewDisplayModes)[number];
