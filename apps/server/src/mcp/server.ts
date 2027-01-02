import { displayName } from "@diorama-server/core/auth/display-names";
import type { OAuthStore } from "@diorama-server/core/auth/oauth-store";
import { orgMemberSchema } from "@diorama-server/core/auth/principal";
import type { ContentAccess } from "@diorama-server/core/content/content-access";
import { hashSecret } from "@diorama-server/core/crypto/secrets";
import type { OrgStore } from "@diorama-server/core/orgs/org-store";
import type { Services } from "@diorama-server/core/services";
import {
  type AuthInfo,
  OAuthError,
  OAuthErrorCode,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import type { Config } from "../config.ts";
import type { ClientNames } from "../oauth/client-names.ts";
import { clientInfoSchema } from "../shared/client-info.ts";
import { version } from "../shared/version.ts";
import type { ViewRouter } from "../view-router.ts";

import { appIcon } from "./app-icon.ts";
import { registerCommentEvents } from "./comment-events.ts";
import { registerCommentTools } from "./comment-tools.ts";
import { registerDataTools } from "./data-tools.ts";
import { registerDioramaResources } from "./diorama-resources.ts";
import { registerDioramaTools } from "./diorama-tools.ts";
import { registerFeedbackTools } from "./feedback-tool.ts";
import { McpAppsServer } from "./mcp-apps-server.ts";
import { type PageGuide, registerPageGuide } from "./page-guide.ts";
import { serverInstructions } from "./server-instructions.ts";
import { registerSharingProposalTools } from "./sharing-proposal-tools.ts";
import { registerSpaceTools } from "./space-tools.ts";
import { memberSummary, summariseWith } from "./summaries.ts";
import { registerViewerResources, type ViewerResources, viewerMeta } from "./view-resource.ts";
import { registerViewTools } from "./view-tools.ts";

export const createTokenVerifier = (store: OAuthStore): OAuthTokenVerifier => ({
  verifyAccessToken: async (token) => {
    const issued = await store.getAccessToken(hashSecret(token));
    if (!issued) throw new OAuthError(OAuthErrorCode.InvalidToken, "Unknown or expired token");
    return {
      token,
      clientId: issued.clientId,
      scopes: [],
      expiresAt: Math.floor(issued.expiresAt.epochMilliseconds / 1000),
      resource: new URL(issued.resource),
      extra: {
        principal: issued.principal,
        grantId: issued.grantId,
        sharesFromChat: issued.sharesFromChat,
        sendsFeedback: issued.sendsFeedback,
      },
    };
  },
});

const authExtraSchema = z.object({
  principal: orgMemberSchema,
  grantId: z.uuid(),
  sharesFromChat: z.boolean(),
  sendsFeedback: z.boolean(),
});

export const authFrom = (authInfo: AuthInfo | undefined) => authExtraSchema.parse(authInfo?.extra);

export const createMcpServer = async ({
  config,
  era,
  authInfo,
  request,
  dioramasFor,
  commentsFor,
  commentEventsFor,
  dataFor,
  proposalsFor,
  sharingFor,
  spacesFor,
  feedbackFor,
  orgs,
  viewRouter,
  clientNames,
  contentAccess,
  viewerResources,
  pageGuide,
}: {
  config: Config;
  era: "legacy" | "modern";
  authInfo: AuthInfo | undefined;
  request: Request | undefined;
  dioramasFor: Services["dioramasFor"];
  commentsFor: Services["commentsFor"];
  commentEventsFor: Services["commentEventsFor"];
  dataFor: Services["dataFor"];
  proposalsFor: Services["proposalsFor"];
  sharingFor: Services["sharingFor"];
  spacesFor: Services["spacesFor"];
  feedbackFor: Services["feedbackFor"];
  orgs: OrgStore;
  viewRouter: ViewRouter;
  clientNames: ClientNames;
  contentAccess: ContentAccess;
  viewerResources: ViewerResources;
  pageGuide: PageGuide;
}) => {
  const { principal, grantId, sharesFromChat, sendsFeedback } = authFrom(authInfo);
  const server = new McpAppsServer(
    { name: "diorama", title: config.appName, version, icons: [appIcon] },
    { instructions: serverInstructions(config), extensions: [pageGuide.skill] },
  );
  const clientName = async () => {
    // oxlint-disable-next-line typescript/no-deprecated -- the only accessor that covers both protocol eras
    const client = server.server.getClientVersion();
    const selfChosen = displayName(client?.title ?? null) ?? displayName(client?.name ?? null);
    if (selfChosen !== null) return selfChosen;
    const registered =
      authInfo?.clientId === undefined ? undefined : await clientNames(authInfo.clientId);
    return registered === undefined || registered.type === "unnamed" ? null : registered.name;
  };
  const org = await orgs.getOrg(principal.orgId);
  const { kind: orgKind } = org;
  const dioramas = dioramasFor(principal);
  registerViewerResources(server, viewerResources);
  registerDioramaTools(server, {
    config,
    principal,
    oauthGrantId: grantId,
    orgKind,
    dioramas,
    contentAccess,
    viewerResources,
    pageEssentials: pageGuide.essentials,
  });
  registerDioramaResources(server, { config, principal, dioramas });
  registerPageGuide(server, pageGuide);
  registerCommentTools(server, {
    config,
    principal,
    comments: commentsFor({ principal }),
    agentComments: async () =>
      commentsFor({ principal, agent: { name: (await clientName()) ?? "An agent", grantId } }),
  });

  registerCommentEvents(server, {
    config,
    principal,
    events: commentEventsFor({ principal, grantId }),
    tokenExpiresAt: authInfo?.expiresAt,
  });

  registerDataTools(server, { principal, data: dataFor(principal) });
  registerViewTools(server, {
    router: viewRouter,
    principal,
    sharesFromChat,
    clientName: async () => (await clientName()) ?? "Unnamed app",
  });

  const summarise = summariseWith(config, principal);
  registerSharingProposalTools(server, {
    proposals: proposalsFor(principal, { id: grantId, sharesFromChat }),
    orgKind,
    summarise,
  });
  if (orgKind === "team") {
    registerSpaceTools(server, {
      config,
      principal,
      sharing: sharingFor(principal),
      spaces: spacesFor({ principal, orgRole: "member" }, principal.orgId),
      sharesFromChat,
      summarise,
    });
  }

  if (config.feedbackEnabled) {
    registerFeedbackTools(server, {
      appName: config.appName,
      org,
      sendsFeedback,
      clientName,
      userAgent: request?.headers.get("user-agent") ?? null,
      feedback: feedbackFor(principal),
    });
  }

  if (config.nodeEnv !== "production") {
    server.registerTool(
      "get-client-info",
      {
        title: "Get client info",
        description:
          "Debug only: the signed-in user, the token's client and this server's setup. Where the client shows MCP Apps, the view adds what the host tells it.",
        outputSchema: clientInfoSchema,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        _meta: viewerMeta(viewerResources.fullscreen, ["global", "thread"]),
      },
      async (ctx) => {
        const info = clientInfoSchema.parse({
          principal: memberSummary(principal),
          token: {
            clientId: authInfo?.clientId,
            scopes: authInfo?.scopes,
            expiresAt: authInfo?.expiresAt,
            resource: authInfo?.resource?.href,
          },
          // oxlint-disable-next-line typescript/no-deprecated -- the only accessor that covers both protocol eras
          mcpClient: server.server.getClientVersion(),
          mcpEra: era,
          // oxlint-disable-next-line typescript/no-deprecated -- the only accessor that covers both protocol eras
          mcpClientCapabilities: server.server.getClientCapabilities(),
          mcpRequest: {
            id: String(ctx.mcpReq.id),
            sessionId: ctx.sessionId,
            // oxlint-disable-next-line no-underscore-dangle -- MCP's name for the field
            meta: ctx.mcpReq._meta,
          },
          httpRequest: { userAgent: request?.headers.get("user-agent") ?? undefined },
          server: {
            nodeEnv: config.nodeEnv,
            publicUrl: config.publicUrl.href,
            oidcIssuer: principal.issuer,
            nodeVersion: process.version,
          },
        });
        return {
          content: [{ type: "text", text: JSON.stringify(info, null, 2) }],
          structuredContent: info,
        };
      },
    );
  }

  return server;
};
