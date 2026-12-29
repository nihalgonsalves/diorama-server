import { getUiCapability, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import {
  type Icon,
  McpServer,
  type RegisteredTool,
  type ScopeChallengeHandler,
  type StandardSchemaWithJSON,
  type ToolAnnotations,
  type ToolCallback,
} from "@modelcontextprotocol/server";

import { appOnly, mcpAppsMetaKeys } from "./tool-results.ts";

const hiddenMetaKeys = new Set<string>(mcpAppsMetaKeys);

export type McpAppsSupport = "none" | "declared-or-unknown";

/** Fits tools' descriptions, metadata and listing to the client's support for MCP Apps. */
export class McpAppsServer extends McpServer {
  mcpAppsSupport(): McpAppsSupport {
    // oxlint-disable-next-line typescript/no-deprecated -- the only accessor that covers both protocol eras
    const capabilities = this.server.getClientCapabilities();
    return capabilities === undefined ||
      getUiCapability(capabilities)?.mimeTypes?.includes(RESOURCE_MIME_TYPE) === true
      ? "declared-or-unknown"
      : "none";
  }

  override registerTool<InputArgs extends StandardSchemaWithJSON | undefined = undefined>(
    name: string,
    {
      description = "",
      onlyWithMcpApps = false,
      ...config
    }: {
      title?: string;
      description?: string | ((support: McpAppsSupport) => string);
      onlyWithMcpApps?: boolean;
      inputSchema?: InputArgs;
      outputSchema?: StandardSchemaWithJSON;
      annotations?: ToolAnnotations;
      icons?: Icon[];
      scopeChallenge?: ScopeChallengeHandler;
      _meta?: Record<string, unknown>;
    },
    cb: ToolCallback<InputArgs>,
  ): RegisteredTool {
    let describeFor = typeof description === "function" ? description : () => description;
    const tool = super.registerTool(
      name,
      { ...config, description: describeFor("declared-or-unknown") },
      cb,
    );
    let { _meta: meta, enabled } = tool;
    // With setters, the SDK's `update`, `enable` and `disable` still work.
    Object.defineProperties(tool, {
      description: {
        get: () => describeFor(this.mcpAppsSupport()),
        set: (next: string) => {
          describeFor = () => next;
        },
      },
      _meta: {
        get: () =>
          this.mcpAppsSupport() === "declared-or-unknown" || meta === undefined
            ? meta
            : Object.fromEntries(Object.entries(meta).filter(([key]) => !hiddenMetaKeys.has(key))),
        set: (next: Record<string, unknown> | undefined) => {
          meta = next;
        },
      },
      enabled: {
        get: () =>
          enabled &&
          (this.mcpAppsSupport() !== "none" || !(onlyWithMcpApps || meta?.["ui"] === appOnly)),
        set: (next: boolean) => {
          enabled = next;
        },
      },
    });
    return tool;
  }
}
