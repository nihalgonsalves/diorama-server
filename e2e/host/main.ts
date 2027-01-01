import type { CallToolRequest, CallToolResult } from "@modelcontextprotocol/client";
import {
  AppBridge,
  type McpUiHostCapabilities,
  type McpUiHostContext,
  PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";

/** The fields tests change; `toolInfo`'s type is too deep for Playwright's argument types. */
export type HostContextChanges = Pick<
  McpUiHostContext,
  | "theme"
  | "styles"
  | "displayMode"
  | "availableDisplayModes"
  | "containerDimensions"
  | "safeAreaInsets"
>;

type RefusableEvent = "message" | "open-link" | "download-file";
type Refusable = RefusableEvent | "display-mode";
type PageRequestEvent = RefusableEvent | "update-model-context";

export type HostConfig = {
  hostName: string;
  viewUrl: string;
  viewAllow: string;
  capabilities: McpUiHostCapabilities;
  hostContext: McpUiHostContext;
  toolInput: Record<string, unknown>;
  toolResult: CallToolResult;
  proxiesTools: boolean;
  refuses: Refusable[];
};

export type HostEvent =
  | { type: PageRequestEvent; params: unknown }
  | { type: "size-changed"; params: { width?: number | undefined; height?: number | undefined } }
  | { type: "request-display-mode"; params: { mode: string } };

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- augments the DOM's Window
  interface Window {
    hostConfig: HostConfig;
    hostCallTool: (params: CallToolRequest["params"]) => Promise<CallToolResult>;
    hostRecord: (event: HostEvent) => Promise<void>;
    hostTeardown: () => Promise<unknown>;
    hostUpdateContext: (changes: HostContextChanges) => void;
  }
}

const config = window.hostConfig;

const frame = document.createElement("iframe");
frame.id = "view";
frame.sandbox.add("allow-scripts", "allow-same-origin");
frame.allow = config.viewAllow;
frame.style.width = "100%";
frame.style.border = "0";
document.body.append(frame);
if (!frame.contentWindow) throw new Error("The view's frame has no window");

const bridge = new AppBridge(
  null,
  { name: config.hostName, version: "0.0.0" },
  config.capabilities,
  {
    hostContext: config.hostContext,
  },
);

const record = (type: PageRequestEvent) => async (params: unknown) => {
  await window.hostRecord({ type, params });
  return {};
};

const recordOrRefuse = (type: RefusableEvent) => async (params: unknown) => {
  await window.hostRecord({ type, params });
  return { isError: config.refuses.includes(type) };
};

bridge.oncalltool = async (params) => {
  if (!config.proxiesTools) throw new Error("This host doesn't proxy tool calls");
  return window.hostCallTool(params);
};
// oxlint-disable-next-line unicorn/prefer-add-event-listener -- a request handler, not a DOM event
bridge.onmessage = recordOrRefuse("message");
bridge.onupdatemodelcontext = record("update-model-context");
bridge.onopenlink = recordOrRefuse("open-link");
bridge.ondownloadfile = recordOrRefuse("download-file");
let hostContext = config.hostContext;

/** A fixed container height is the host's to set; otherwise the frame takes the view's. */
const sizeFrame = (height: number | undefined) => {
  const dimensions = hostContext.containerDimensions;
  if (dimensions !== undefined && "height" in dimensions) {
    frame.style.height = `${dimensions.height}px`;
  } else if (height !== undefined) {
    frame.style.height = `${height}px`;
  }
};
sizeFrame(undefined);

bridge.addEventListener("sizechange", (params) => {
  sizeFrame(params.height);
  void window.hostRecord({ type: "size-changed", params });
});
bridge.addEventListener("initialized", () => {
  void (async () => {
    await bridge.sendToolInput({ arguments: config.toolInput });
    await bridge.sendToolResult(config.toolResult);
  })();
});

window.hostTeardown = async () => bridge.teardownResource({});
window.hostUpdateContext = (changes) => {
  hostContext = { ...hostContext, ...changes };
  sizeFrame(undefined);
  bridge.setHostContext(hostContext);
};

bridge.onrequestdisplaymode = async ({ mode }) => {
  await window.hostRecord({ type: "request-display-mode", params: { mode } });
  if (
    !config.refuses.includes("display-mode") &&
    hostContext.availableDisplayModes?.includes(mode) === true
  ) {
    window.hostUpdateContext({ displayMode: mode });
  }
  return { mode: hostContext.displayMode ?? "inline" };
};

await bridge.connect(new PostMessageTransport(frame.contentWindow, frame.contentWindow));
frame.src = config.viewUrl;
