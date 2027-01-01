import type { App } from "@modelcontextprotocol/ext-apps";

/**
 * Claude gives no frame origins to views of servers added with `claude mcp` or `.mcp.json`. Delete
 * this hint when it does.
 */
export const connectorMayHelp = (host: ReturnType<App["getHostVersion"]>) =>
  host?.name === "Claude";

export const connectorHint =
  "To see dioramas here, add this server as a connector on claude.ai, and remove it from Claude Code. This only works if Claude’s servers can reach it over the internet.";
