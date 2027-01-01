import type { AuthorizationRequest } from "@diorama-server/core/auth/oauth-store";

export type RecognisedClient =
  | "antigravity"
  | "chatgpt"
  | "claude"
  | "grok"
  | "linear"
  | "notion"
  | "unrecognised";

const clientsById = new Map<string, RecognisedClient>([
  ["https://claude.ai/oauth/mcp-oauth-client-metadata", "claude"],
  ["https://chatgpt.com/oauth/client.json", "chatgpt"],
  ["https://grok.com/oauth/mcp-client.json", "grok"],
  ["https://antigravity.google/oauth/client-metadata.json", "antigravity"],
  ["https://app.notion.com/oauth/mcp-client-metadata.json", "notion"],
  ["https://www.notion.so/oauth/mcp-client-metadata.json", "notion"],
  ["https://linear.app/.well-known/oauth-client-metadata/mcp.json", "linear"],
]);

/** Any program on a computer can use a client's id with a loopback redirect, so only the client's own origin counts. */
export const recognisedClient = ({
  clientId,
  redirectUri,
}: Pick<AuthorizationRequest, "clientId" | "redirectUri">): RecognisedClient => {
  const client = clientsById.get(clientId);
  return client !== undefined && new URL(redirectUri).origin === new URL(clientId).origin
    ? client
    : "unrecognised";
};
