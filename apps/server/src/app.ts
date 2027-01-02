import type { AccountDeletionStore } from "@diorama-server/core/auth/account-deletion-store";
import type { MemberStore } from "@diorama-server/core/auth/member-store";
import type { OAuthStore } from "@diorama-server/core/auth/oauth-store";
import type { ProviderCheckStore } from "@diorama-server/core/auth/provider-check-store";
import type { SessionStore } from "@diorama-server/core/auth/session-store";
import type { ChangeFeed } from "@diorama-server/core/changes/change-feed";
import type { HealthChecks } from "@diorama-server/core/http/health-checks";
import { orgPath } from "@diorama-server/core/orgs/org-paths";
import type { OrgStore } from "@diorama-server/core/orgs/org-store";
import type { Services } from "@diorama-server/core/services";
import type { InvitationStore } from "@diorama-server/core/sharing/invitation-store";
import { answerFailureWithoutLogging, logRequests } from "@diorama-server/logging/requests";
import { returnPathFrom } from "@diorama-server/protocol/shell";
import { traceRequests } from "@diorama-server/telemetry/trace-requests";
import { hostHeaderValidation } from "@modelcontextprotocol/hono";
import {
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  oauthMetadataResponse,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { rateLimiter } from "hono-rate-limiter";
import { contextStorage } from "hono/context-storage";
import type { BlankEnv, BlankInput } from "hono/types";

import { builtAssetsPrefix } from "./assets/paths.ts";
import { createAccountDeletion, type SendAccountDeleted } from "./auth/account-deletion.ts";
import { createProviderChecks } from "./auth/provider-checks.ts";
import { createReviewSignIn } from "./auth/review-sign-in.ts";
import { requireSameOrigin } from "./auth/same-origin.ts";
import { createBrowserSessions, type SessionEnv } from "./auth/session.ts";
import { createUpstreamLogin } from "./auth/upstream-login.ts";
import type { Config } from "./config.ts";
import { createUnsubscribeLinks } from "./email/unsubscribe-links.ts";
import { createPages, type PageRenderer } from "./http/pages.ts";
import { forwardedClientAddress, rateLimitKey } from "./http/rate-limit.ts";
import { defaultSecurityHeaders } from "./http/security-headers.ts";
import { logger } from "./logger.ts";
import { createMcpEndpoint } from "./mcp/mcp-endpoint.ts";
import { createPageGuide } from "./mcp/page-guide.ts";
import { createMcpServer, createTokenVerifier } from "./mcp/server.ts";
import { createViewer } from "./mcp/view-resource.ts";
import type { Mode } from "./modes/mode.ts";
import {
  authorizationServerMetadata,
  createAuthorizationServer,
} from "./oauth/authorization-server.ts";
import { createClientMetadataResolver } from "./oauth/client-metadata.ts";
import { createClientNames } from "./oauth/client-names.ts";
import { createPendingConsents } from "./oauth/pending-consents.ts";
import type { JsonFetcher } from "./oauth/safe-fetch.ts";
import { createConnectedAppsData, createSignedInBrowsersData } from "./routes/account-page.ts";
import { createActivityData, createFeedbackData, createSpacesData } from "./routes/admin-page.ts";
import { apiBodyLimit, apiErrorResponse, createApiHandler } from "./routes/api.ts";
import { createAppIconRoutes } from "./routes/app-icons.ts";
import { createDeletedData } from "./routes/deleted-page.ts";
import { createDocsMarkdownRoute } from "./routes/docs-markdown.ts";
import { createDownloadRoutes } from "./routes/downloads.ts";
import { createDraftRoutes } from "./routes/drafts.ts";
import { createIndexData, createSpaceLibraryData } from "./routes/index-page.ts";
import { createInvitationData } from "./routes/invitation-page.ts";
import { createLlmsTxtRoute } from "./routes/llms-txt.ts";
import { createOpenRoutes } from "./routes/open.ts";
import { createSearchEngineRoutes } from "./routes/search-engines.ts";
import { createShellData } from "./routes/shell.ts";
import { createThumbnailRoutes } from "./routes/thumbnails.ts";
import { createUnsubscribeRoutes } from "./routes/unsubscribe.ts";
import { apiPrefix } from "./shared/api.ts";
import { unsubscribePath } from "./shared/invitations.ts";
import { llmsTxtPath } from "./shared/llms-txt.ts";
import { signInPath } from "./shared/shell.ts";
import { createViewRouter } from "./view-router.ts";

const assetsRoute = `${builtAssetsPrefix}*`;

type RateLimitBinding = {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
};

export const createApp = ({
  config,
  mode,
  orgs,
  store,
  members,
  providerCheckStore,
  sessions,
  changes,
  accountDeletions,
  sendAccountDeleted,
  draftAccess,
  fetchClientMetadata,
  healthChecks,
  dioramasFor,
  commentsFor,
  commentEventsFor,
  sharingFor,
  proposalsFor,
  invitationsFor,
  invitations,
  dataFor,
  spacesFor,
  feedbackFor,
  feedbackAdminFor,
  contentAccess,
  pageRenderer,
  oauthRateLimit,
  compressResponses,
}: Services & {
  config: Config;
  mode: Mode;
  orgs: OrgStore;
  store: OAuthStore;
  members: MemberStore;
  providerCheckStore: ProviderCheckStore;
  sessions: SessionStore;
  changes: ChangeFeed;
  accountDeletions: AccountDeletionStore;
  sendAccountDeleted: SendAccountDeleted | undefined;
  invitations: InvitationStore;
  pageRenderer: PageRenderer;
  fetchClientMetadata: JsonFetcher;
  healthChecks: HealthChecks;
  oauthRateLimit?: RateLimitBinding;
  /** Not on Workers, where Cloudflare does it. */
  compressResponses?: MiddlewareHandler;
}) => {
  const metadataOptions = {
    oauthMetadata: authorizationServerMetadata(config),
    resourceServerUrl: config.mcpUrl,
    resourceName: config.appName,
    dangerouslyAllowInsecureIssuerUrl: config.publicUrl.protocol === "http:",
  };
  const requireAuth = requireBearerAuth({
    verifier: createTokenVerifier(store),
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(config.mcpUrl),
    expectedResource: config.mcpUrl,
  });
  const clientNames = createClientNames(config.serverSecrets);
  const viewer = createViewer(config, { reload: config.nodeEnv === "development" });
  const pageGuide = createPageGuide(config.pageSources);
  const viewRouter = createViewRouter({
    config,
    dioramasFor,
    commentsFor,
    sharingFor,
    spacesFor,
  });
  const mcpHandler = createMcpHandler(async ({ era, authInfo, requestInfo }) =>
    createMcpServer({
      config,
      era,
      authInfo,
      request: requestInfo,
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
      viewerResources: await viewer(),
      pageGuide: await pageGuide,
    }),
  );

  const unsubscribeLinks = createUnsubscribeLinks(config);
  const libraryData = createIndexData({ config, dioramasFor });
  const spaceLibraryData = createSpaceLibraryData({ config, dioramasFor });
  const deletedData = createDeletedData({ dioramasFor });
  const connectedAppsData = createConnectedAppsData({ store, clientNames });
  const signedInBrowsersData = createSignedInBrowsersData({ sessions });
  const spacesData = createSpacesData({ spacesFor });
  const pages = createPages({
    config,
    mode,
    renderer: pageRenderer,
    data: {
      index: libraryData,
      spaceLibrary: spaceLibraryData,
      shell: createShellData({ config, dioramasFor }),
      deleted: deletedData,
      connectedApps: connectedAppsData,
      signedInBrowsers: signedInBrowsersData,
      adminAccess: async (session) => spacesFor(session, session.principal.orgId).authorizeAdmin(),
      spaces: spacesData,
      activity: createActivityData({ spacesFor }),
      feedback: createFeedbackData({ config, feedbackAdminFor }),
      invitation: createInvitationData({ invitationsFor, providers: mode.providers }),
      unsubscribingEmail: unsubscribeLinks.emailIn,
      orgOf: async ({ orgId }) => orgs.getOrg(orgId),
    },
  });
  const upstreamLogin = createUpstreamLogin({ config, members, mode });
  const providerChecks = createProviderChecks({
    store: providerCheckStore,
    members,
    mode,
    serverSecrets: config.serverSecrets,
  });
  const browserSessions = createBrowserSessions({
    config,
    sessions,
    providerChecks,
    upstreamLogin,
    pages,
    mode,
  });
  const accountDeletion = createAccountDeletion({
    store: accountDeletions,
    sendAccountDeleted,
    browserSessions,
    upstreamLogin,
    mode,
  });
  const requesterKey = (c: Context) =>
    rateLimitKey(forwardedClientAddress(c.req.header("x-forwarded-for"), config.trustedProxyHops));
  const authorizationServer = createAuthorizationServer({
    config,
    store,
    pages,
    providerChecks,
    pendingConsents: createPendingConsents({ config, store }),
    browserSessions,
    upstreamLogin,
    resolveClientMetadata: createClientMetadataResolver(fetchClientMetadata),
    clientNames,
    requesterKey,
    mode,
  });

  const app = new Hono();
  app.onError(answerFailureWithoutLogging);

  app.use(defaultSecurityHeaders(config));
  // Before the host check, because orchestrators send probes to the server's address.
  for (const [path, check] of Object.entries(healthChecks)) app.get(path, check);
  app.use(traceRequests());
  app.use(
    logRequests({ logger, successLevelOf: (route) => (route === assetsRoute ? "debug" : "info") }),
  );
  app.use(hostHeaderValidation([config.publicUrl.hostname]));
  // For Waku's pages, which run outside Hono's handlers.
  app.use(contextStorage());
  // Before the same-origin check: drafts' files authenticate without cookies and refuse browsers outright.
  app.route("/", createDraftRoutes(draftAccess));
  if (compressResponses) app.use(compressResponses);
  // Endpoints for MCP clients and mail apps, which call cross-origin and authenticate without cookies.
  app.use(
    requireSameOrigin({
      except: ["/oauth/register", "/oauth/token", "/oauth/revoke", "/mcp", unsubscribePath],
    }),
  );

  const { openAiAppsChallenge } = config;
  if (openAiAppsChallenge !== undefined) {
    app.get("/.well-known/openai-apps-challenge", (c) => c.text(openAiAppsChallenge));
  }
  app.on(
    ["GET", "OPTIONS"],
    "/.well-known/*",
    async (c) => oauthMetadataResponse(c.req.raw, metadataOptions) ?? c.notFound(),
  );

  if (config.oauthRateLimitPerMinute > 0) {
    // Defence in depth. Limits at the edge are preferable in production.
    const limiter = oauthRateLimit
      ? rateLimiter<BlankEnv, string, BlankInput>({
          binding: oauthRateLimit,
          keyGenerator: requesterKey,
          message: (c) => {
            c.header("retry-after", "60");
            return "Too many requests, please try again later.";
          },
        })
      : rateLimiter<BlankEnv, string, BlankInput>({
          windowMs: Temporal.Duration.from({ minutes: 1 }).total("milliseconds"),
          limit: config.oauthRateLimitPerMinute,
          standardHeaders: "draft-7",
          keyGenerator: requesterKey,
        });
    app.use("/oauth/*", limiter);
    app.use("/auth/*", limiter);
  }

  if (pageRenderer.assets) {
    app.get(assetsRoute, pageRenderer.assets, async (c) => c.notFound());
  }

  app.route("/", createAppIconRoutes(config.appName));
  app.route("/", authorizationServer.routes);
  app.route("/", browserSessions.routes);
  if (mode.staticLogins.length > 0) {
    app.route(
      "/",
      createReviewSignIn({
        config,
        logins: mode.staticLogins,
        upstreamLogin,
        pages,
        requesterKey,
      }),
    );
  }
  app.route(
    "/",
    upstreamLogin.callbackRoutes({
      mcp: authorizationServer.finishSignIn,
      browser: browserSessions.finishSignIn,
      "confirm-account-deletion": accountDeletion.finishConfirmation,
    }),
  );

  const api = new Hono<SessionEnv>();
  api.use(async (c, next) => {
    await next();
    c.header("cache-control", "no-store");
  });
  api.use(browserSessions.requireSession(() => apiErrorResponse("UNAUTHORIZED")));
  api.use(apiBodyLimit);
  api.all(
    "*",
    createApiHandler({
      clientNames,
      accountDeletion,
      config,
      contentAccess,
      getSession: browserSessions.getSession,
      dioramasFor,
      commentsFor,
      sharingFor,
      invitationsFor,
      dataFor,
      libraryData,
      spaceLibraryData,
      deletedData,
      connectedAppsData,
      signedInBrowsersData,
      spacesData,
      spacesFor,
      feedbackAdminFor,
      changes,
      oauthStore: store,
      sessionStore: sessions,
      viewRouter,
    }),
  );
  app.route(apiPrefix, api);
  app.route(
    "/",
    createThumbnailRoutes({
      requireSession: browserSessions.requireSession(() => new Response(null, { status: 404 })),
      dioramasFor,
    }),
  );
  const signInFirst = browserSessions.requireSession((c) =>
    c.redirect(new URL(signInPath(returnPathFrom(new URL(c.req.url))), config.publicUrl), 303),
  );
  app.route("/", createDownloadRoutes({ requireSession: signInFirst, dioramasFor }));
  app.route(
    "/",
    createOpenRoutes({ config, requireSession: signInFirst, contentAccess, dioramasFor }),
  );
  app.route("/", createLlmsTxtRoute({ config, mode }));
  app.route("/", createDocsMarkdownRoute({ config, mode }));
  if (mode.signUp.type === "open") {
    app.route("/", createSearchEngineRoutes({ config, orgKind: mode.orgKind }));
  }
  app.get("/", browserSessions.loadSession, async (c) => {
    c.header("cache-control", "no-store");
    const { signedIn } = c.var;
    if (signedIn) return c.redirect(orgPath(signedIn.principal.orgSlug), 303);
    switch (mode.signUp.type) {
      case "open":
        c.header("link", `<${llmsTxtPath}>; rel="describedby"; type="text/plain"`);
        return pages.renderHome(c);
      case "members-only":
        return c.redirect(new URL(signInPath("/"), config.publicUrl), 303);
      default:
        return mode.signUp satisfies never;
    }
  });

  if (invitationsFor) {
    app.route("/", createUnsubscribeRoutes({ unsubscribeLinks, invitations, pages }));
  }
  app.route("/", createMcpEndpoint({ requireAuth, handler: mcpHandler }));

  // Waku renders it for paths without a page; requested by name, it would answer 200.
  app.get("/404", async (c) => c.notFound());
  // Last: Waku renders what no route answered, a page or its 404. Pages take no other methods.
  app.get("*", browserSessions.loadSession, async (c) => pages.render(c, c.var.signedIn));

  return app;
};
