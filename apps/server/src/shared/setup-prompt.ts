import { connectDocsPath, docsMarkdownPath } from "./docs.ts";
import type { McpServerInfo } from "./supported-apps.ts";

export const setupPrompt = ({ appName, mcpUrl }: McpServerInfo, firstRequest: string) => {
  const connectGuideUrl = new URL(docsMarkdownPath(connectDocsPath), mcpUrl).href;
  return `Help me connect this app to ${appName}, using its steps in ${connectGuideUrl} as a guide. Run the commands you can, and tell me what I need to do myself, such as signing in or restarting. ${firstRequest}`;
};
