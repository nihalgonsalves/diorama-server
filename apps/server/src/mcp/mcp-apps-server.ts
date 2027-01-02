import { getUiCapability, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import {
  type Icon,
  McpServer,
  type RegisteredTool,
  type ScopeChallengeHandler,
  type StandardSchemaWithJSON,
  type ToolCallback,
} from "@modelcontextprotocol/server";

import { appOnly, mcpAppsMetaKeys } from "./tool-results.ts";

const hiddenMetaKeys = new Set<string>(mcpAppsMetaKeys);

const securitySchemes = [{ type: "oauth2", scopes: [] }];

export type McpAppsSupport = "none" | "declared-or-unknown";

/** ChatGPT's plugin review refuses tools that leave these hints to MCP's defaults. */
export type ExplicitToolAnnotations =
  | { readOnlyHint: true; destructiveHint: false; openWorldHint: boolean }
  | {
      readOnlyHint: false;
      destructiveHint: boolean;
      idempotentHint: boolean;
      openWorldHint: boolean;
    };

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
      describeFor = () => description,
      onlyWithMcpApps = false,
      _meta,
      ...config
    }: {
      title?: string;
      description?: string;
      describeFor?: (support: McpAppsSupport) => string;
      onlyWithMcpApps?: boolean;
      inputSchema?: InputArgs;
      outputSchema?: StandardSchemaWithJSON;
      annotations: ExplicitToolAnnotations;
      icons?: Icon[];
      scopeChallenge?: ScopeChallengeHandler;
      _meta?: Record<string, unknown>;
    },
    cb: ToolCallback<InputArgs>,
  ): RegisteredTool {
    let currentDescription = describeFor;
    const tool = super.registerTool(
      name,
      {
        ...config,
        description: describeFor("declared-or-unknown"),
        _meta: { ..._meta, securitySchemes },
      },
      cb,
    );
    let { _meta: meta, enabled } = tool;
    // With setters, the SDK's `update`, `enable` and `disable` still work.
    Object.defineProperties(tool, {
      description: {
        get: () => currentDescription(this.mcpAppsSupport()),
        set: (next: string) => {
          currentDescription = () => next;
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
