import type { McpAppsSupport } from "../mcp-apps-server.ts";

export const pageHelp =
  'Pages follow page_guide: a <title> and <meta name="description">, light and dark themes, and the runtime for page data and talking to the chat.';
export const resolvesHelp =
  "When the version acts on comments, give their thread ids in resolves to resolve them as it publishes.";
export const shownHelp: Record<McpAppsSupport, string> = {
  "declared-or-unknown":
    "Where this client shows MCP Apps, the result shows the user a card for the new version, which they can open; once you're done changing it, call open_diorama to show the page itself. Elsewhere, give them diorama.url.",
  none: "To show the user the result, give them diorama.url.",
};
