import chatGptDrawing from "../assets/apps/chatgpt.svg?inline";
import claudeDrawing from "../assets/apps/claude.svg?inline";
import gooseDrawing from "../assets/apps/goose.svg?inline";
import grokBuildDrawing from "../assets/apps/grok-build.svg?inline";
import vsCodeDrawing from "../assets/apps/vs-code.svg?inline";

export type McpServerInfo = { appName: string; mcpUrl: string };

export type InstructionStep = {
  heading: string;
  text?: string;
  copy?: string;
  open?: { label: string; url: string };
};

export type SupportedApp = {
  id: string;
  name: string;
  formerName?: string;
  shows: { type: "in-chat"; drawing: string } | { type: "as-link" };
  connect:
    | { type: "link"; urlFor: (server: McpServerInfo) => string }
    | { type: "steps"; stepsFor: (server: McpServerInfo) => InstructionStep[] };
};

const serverIdOf = (appName: string) =>
  appName
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "") || "diorama";

const query = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join("&");

const base64Of = (text: string) => new TextEncoder().encode(text).toBase64();

export const supportedApps: readonly SupportedApp[] = [
  {
    id: "claude",
    name: "Claude",
    shows: { type: "in-chat", drawing: claudeDrawing },
    connect: {
      type: "link",
      urlFor: ({ appName, mcpUrl }) =>
        `https://claude.ai/customize/connectors?${query({
          modal: "add-custom-connector",
          connectorName: appName,
          connectorUrl: mcpUrl,
          open_in_browser: "1",
        })}`,
    },
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    shows: { type: "in-chat", drawing: chatGptDrawing },
    connect: {
      type: "steps",
      stepsFor: ({ mcpUrl }) => [
        { heading: "Copy the server address", copy: mcpUrl },
        {
          heading: "Add it in ChatGPT",
          text: "In Plugins, choose “Add”, then “Add custom MCP server”. Paste the address and keep OAuth selected.",
          open: { label: "Open ChatGPT Plugins", url: "https://chatgpt.com/plugins" },
        },
        {
          heading: "Connect and sign in",
          text: "Create the plugin, choose “Connect”, and allow access.",
        },
      ],
    },
  },
  {
    id: "vs-code",
    name: "VS Code",
    shows: { type: "in-chat", drawing: vsCodeDrawing },
    connect: {
      type: "link",
      urlFor: ({ appName, mcpUrl }) =>
        `vscode:mcp/install?${encodeURIComponent(
          JSON.stringify({ name: appName, type: "http", url: mcpUrl }),
        )}`,
    },
  },
  {
    id: "grok-build",
    name: "Grok Build",
    formerName: "Cursor",
    shows: { type: "in-chat", drawing: grokBuildDrawing },
    connect: {
      type: "link",
      urlFor: ({ appName, mcpUrl }) =>
        `cursor://anysphere.cursor-deeplink/mcp/install?${query({
          name: appName,
          config: base64Of(JSON.stringify({ url: mcpUrl })),
        })}`,
    },
  },
  {
    id: "goose",
    name: "goose",
    shows: { type: "in-chat", drawing: gooseDrawing },
    connect: {
      type: "link",
      urlFor: ({ appName, mcpUrl }) =>
        `goose://extension?${query({
          url: mcpUrl,
          type: "streamable_http",
          timeout: "300",
          id: serverIdOf(appName),
          name: appName,
          description: "Publish web pages from a chat",
        })}`,
    },
  },
  {
    id: "claude-code",
    name: "Claude Code",
    shows: { type: "as-link" },
    connect: {
      type: "steps",
      stepsFor: ({ appName, mcpUrl }) => [
        {
          heading: "Add the server",
          copy: `claude mcp add --transport http --scope user ${serverIdOf(appName)} ${mcpUrl}`,
        },
        { heading: "Sign in", copy: `claude mcp login ${serverIdOf(appName)}` },
      ],
    },
  },
];
