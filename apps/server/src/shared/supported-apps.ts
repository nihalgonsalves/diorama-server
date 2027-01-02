import antigravityDrawing from "../assets/apps/antigravity.svg?inline";
import chatGptDrawing from "../assets/apps/chatgpt.svg?inline";
import claudeDrawing from "../assets/apps/claude.svg?inline";
import gooseDrawing from "../assets/apps/goose.svg?inline";
import grokBuildDrawing from "../assets/apps/grok-build.svg?inline";
import vsCodeDrawing from "../assets/apps/vs-code.svg?inline";

import { shortLine } from "./positioning.ts";

export type McpServerInfo = { appName: string; mcpUrl: string };

export type InstructionStep = {
  heading: string;
  text?: string;
  copy?: string;
  open?: { label: string; url: string };
};

export type SupportedAppId =
  | "claude"
  | "claude-code"
  | "chatgpt"
  | "codex"
  | "antigravity"
  | "vs-code"
  | "grok-build"
  | "grok-bot"
  | "goose"
  | "opencode"
  | "gemini";

export type SupportedApp = {
  id: SupportedAppId;
  name: string;
  formerName?: string;
  shows: "in-chat" | "as-link";
  drawing?: string;
  namedOnHomePage?: true;
  connect:
    | { type: "link"; urlFor: (server: McpServerInfo) => string }
    | { type: "steps"; stepsFor: (server: McpServerInfo) => InstructionStep[] };
  guide: {
    title?: string;
    worksIn: string[];
    linkOnlyIn?: string[];
    notIn?: string[];
    before?: string[];
    warning?: { title: string; points: string[]; link: { label: string; url: string } };
    alternative?: (server: McpServerInfo) => InstructionStep;
    docsUrl: string;
  };
};

export const appLabel = ({ name, formerName }: Pick<SupportedApp, "name" | "formerName">) =>
  formerName === undefined ? name : `${name} (formerly ${formerName})`;

export const guideTitle = (app: SupportedApp) => app.guide.title ?? appLabel(app);

export const opensInstalledApp = (connectUrl: string) => !connectUrl.startsWith("https:");

const serverIdOf = (appName: string) =>
  appName
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "") || "diorama";

const query = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join("&");

const mcpServersJson = (appName: string, settings: Record<string, unknown>) =>
  JSON.stringify({ mcpServers: { [serverIdOf(appName)]: settings } }, null, 2);

const base64Of = (text: string) => new TextEncoder().encode(text).toBase64();

export const supportedApps: readonly SupportedApp[] = [
  {
    id: "claude",
    name: "Claude",
    shows: "in-chat",
    drawing: claudeDrawing,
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
    guide: {
      title: "Claude connector (web, desktop, and mobile)",
      worksIn: ["Claude Code, with the same account"],
      linkOnlyIn: ["Claude Code in a terminal"],
      before: ["Team and Enterprise: an owner adds it first"],
      docsUrl:
        "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
    },
  },
  {
    id: "claude-code",
    name: "Claude Code",
    shows: "as-link",
    namedOnHomePage: true,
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
    guide: {
      worksIn: ["Terminal, and the desktop app’s Code tab", "All your projects on this computer"],
      notIn: ["Chats in Claude on the web, desktop and mobile"],
      warning: {
        title: "Where you add it changes what Claude Code can do",
        points: [
          "Added as a Claude connector: the desktop app’s Code tab can show dioramas in the chat.",
          "Added in Claude Code: dioramas open in your browser. In a terminal, Claude Code can also follow new comments with MCP Events, which are experimental and need extra setup.",
          "Added in both: Claude Code uses its own. Chats in Claude aren’t affected.",
        ],
        link: {
          label: "MCP Events in Claude Code",
          url: "https://code.claude.com/docs/en/mcp#mcp-events",
        },
      },
      alternative: ({ appName, mcpUrl }) => ({
        heading: "Or share it with a project",
        text: "Put this in .mcp.json in the project’s main folder. Each person signs in themselves.",
        copy: mcpServersJson(appName, { type: "http", url: mcpUrl }),
      }),
      docsUrl: "https://code.claude.com/docs/en/mcp",
    },
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    shows: "in-chat",
    drawing: chatGptDrawing,
    connect: {
      type: "steps",
      stepsFor: ({ mcpUrl }) => [
        { heading: "Copy the server address", copy: mcpUrl },
        {
          heading: "Add it in ChatGPT",
          text: "In Plugins, choose “Add”, then “Add custom MCP server”. Enter a name, paste the address, and keep OAuth selected. Tick “I understand and want to continue”, then choose “Create as a plugin”.",
          open: { label: "Open ChatGPT Plugins", url: "https://chatgpt.com/plugins" },
        },
        {
          heading: "Connect and sign in",
          text: "Choose “Connect”, sign in, and allow access.",
        },
      ],
    },
    guide: {
      title: "ChatGPT (web, desktop, and mobile)",
      worksIn: [],
      notIn: ["Codex CLI and IDE extension: add it there too"],
      docsUrl: "https://developers.openai.com/api/docs/guides/custom-mcp-server",
    },
  },
  {
    id: "codex",
    name: "Codex",
    shows: "in-chat",
    namedOnHomePage: true,
    connect: {
      type: "steps",
      stepsFor: ({ appName, mcpUrl }) => [
        {
          heading: "Add the server",
          copy: `codex mcp add ${serverIdOf(appName)} --url ${mcpUrl}`,
        },
        {
          heading: "Sign in, if your browser didn’t open",
          copy: `codex mcp login ${serverIdOf(appName)}`,
        },
      ],
    },
    guide: {
      worksIn: ["CLI, IDE extension and ChatGPT desktop app"],
      linkOnlyIn: ["Codex CLI"],
      notIn: ["ChatGPT on the web and mobile: add it there too"],
      alternative: ({ appName, mcpUrl }) => ({
        heading: "Or edit the settings file",
        text: "Put this in ~/.codex/config.toml, then sign in as above.",
        copy: `[mcp_servers.${serverIdOf(appName)}]\nurl = "${mcpUrl}"`,
      }),
      docsUrl: "https://learn.chatgpt.com/docs/extend/mcp",
    },
  },
  {
    id: "antigravity",
    name: "Antigravity",
    shows: "in-chat",
    drawing: antigravityDrawing,
    connect: {
      type: "steps",
      stepsFor: ({ appName, mcpUrl }) => [
        {
          heading: "Add the server",
          text: "Put this in ~/.gemini/config/mcp_config.json. If the file already has servers, copy only the new entry into its mcpServers list.",
          copy: mcpServersJson(appName, { serverUrl: mcpUrl }),
        },
        {
          heading: "Sign in",
          text: "Restart Antigravity. Open “Plugins”, then “Installed”, and choose “Authenticate” next to the server under “MCP Servers”. Sign in and allow access, then copy the code, paste it into Antigravity, and choose “Submit”. In the CLI, run /mcp, choose the server, then “Authenticate”, and paste the code there.",
        },
        {
          heading: "Start a new chat",
          text: "Chats that were already open may not see the server.",
        },
      ],
    },
    guide: {
      worksIn: ["Desktop app"],
      linkOnlyIn: ["Antigravity CLI and IDE"],
      docsUrl: "https://antigravity.google/docs/mcp/",
    },
  },
  {
    id: "vs-code",
    name: "VS Code",
    shows: "in-chat",
    drawing: vsCodeDrawing,
    connect: {
      type: "link",
      urlFor: ({ appName, mcpUrl }) =>
        `vscode:mcp/install?${encodeURIComponent(
          JSON.stringify({ name: appName, type: "http", url: mcpUrl }),
        )}`,
    },
    guide: {
      worksIn: [],
      alternative: ({ appName, mcpUrl }) => ({
        heading: "Or add it to one project",
        text: "Put this in .mcp.json in the project’s main folder.",
        copy: mcpServersJson(appName, { type: "http", url: mcpUrl, tools: ["*"] }),
      }),
      docsUrl: "https://code.visualstudio.com/docs/agent-customization/mcp-servers",
    },
  },
  {
    id: "grok-build",
    name: "Grok Build",
    formerName: "Cursor",
    shows: "in-chat",
    drawing: grokBuildDrawing,
    connect: {
      type: "link",
      urlFor: ({ appName, mcpUrl }) =>
        `cursor://anysphere.cursor-deeplink/mcp/install?${query({
          name: appName,
          config: base64Of(JSON.stringify({ url: mcpUrl })),
        })}`,
    },
    guide: {
      worksIn: ["Desktop app"],
      notIn: ["Cloud agents: add it on the web too"],
      alternative: ({ appName, mcpUrl }) => ({
        heading: "Or add it yourself",
        text: "Put this in ~/.cursor/mcp.json, or in .cursor/mcp.json for one project.",
        copy: mcpServersJson(appName, { url: mcpUrl }),
      }),
      docsUrl: "https://docs.grok.com/build/agents-window/mcp",
    },
  },
  {
    id: "grok-bot",
    name: "Grok Bot",
    shows: "as-link",
    connect: {
      type: "steps",
      stepsFor: ({ appName, mcpUrl }) => [
        {
          heading: "Add a connector",
          text: "In the desktop app, open “Connect apps”, then “Add a custom connector”. Enter this name.",
          copy: serverIdOf(appName),
        },
        {
          heading: "Enter the server address",
          text: "Choose “Remote HTTPS”, paste this as the server URL, and choose “Add plugin”.",
          copy: mcpUrl,
        },
        {
          heading: "Sign in",
          text: "Choose “Authenticate” or “Authorize” when Grok Bot asks, then sign in and allow access.",
        },
      ],
    },
    guide: {
      worksIn: ["Desktop app"],
      notIn: ["Grok on the web and mobile, which is a separate app"],
      before: ["You need a plan that includes Grok Bot"],
      docsUrl: "https://docs.grok.com/grok-bot/computer-and-apps",
    },
  },
  {
    id: "goose",
    name: "goose",
    shows: "in-chat",
    drawing: gooseDrawing,
    connect: {
      type: "link",
      urlFor: ({ appName, mcpUrl }) =>
        `goose://extension?${query({
          url: mcpUrl,
          type: "streamable_http",
          timeout: "300",
          id: serverIdOf(appName),
          name: appName,
          description: shortLine,
        })}`,
    },
    guide: {
      worksIn: [],
      alternative: () => ({
        heading: "Or add it in a terminal",
        text: "Run this, choose “Add Extension”, then “Remote Extension (Streamable HTTP)”, and paste the server address.",
        copy: "goose configure",
      }),
      docsUrl: "https://goose-docs.ai/docs/getting-started/using-extensions/",
    },
  },
  {
    id: "opencode",
    name: "opencode",
    shows: "as-link",
    connect: {
      type: "steps",
      stepsFor: ({ appName, mcpUrl }) => [
        {
          heading: "Add the server",
          copy: `opencode mcp add ${serverIdOf(appName)} --global --url ${mcpUrl}`,
        },
        { heading: "Sign in", copy: `opencode mcp auth ${serverIdOf(appName)}` },
      ],
    },
    guide: {
      worksIn: ["All your projects on this computer"],
      docsUrl: "https://opencode.ai/docs/mcp-servers/",
    },
  },
  {
    id: "gemini",
    name: "Gemini",
    shows: "as-link",
    connect: {
      type: "steps",
      stepsFor: ({ mcpUrl }) => [
        { heading: "Copy the server address", copy: mcpUrl },
        {
          heading: "Add it in Gemini",
          text: "On a computer, open “Settings”, then “Connected Apps”. Under “Custom apps”, add a custom app, paste the address, and choose “Next”.",
          open: { label: "Open Gemini", url: "https://gemini.google.com" },
        },
        { heading: "Sign in", text: "Follow the steps on screen, and allow access." },
        {
          heading: "Use it in a chat",
          text: "Type @ and choose the server, so that Gemini uses it for your request.",
        },
      ],
    },
    guide: {
      worksIn: ["Web and mobile, once you’ve added it on the web"],
      before: [
        "Google limits custom apps to adults in the US, in English, with a personal account",
        "Turn on History in Gemini",
      ],
      docsUrl: "https://support.google.com/gemini/answer/17209137",
    },
  },
];
