import { bearerToken, fromHttpClient } from "@diorama-server/core/auth/agent-requests";
import { sameOriginPath } from "@diorama-server/core/auth/same-origin-path";
import type { ChangeFeed } from "@diorama-server/core/changes/change-feed";
import {
  contentLifetimes,
  type ContentReader,
  grantIsFor,
} from "@diorama-server/core/content/content-access";
import {
  bindingHashParam,
  contentEndpoints,
  createContentHosts,
  openDraftPath,
  openPath,
  type PageHost,
  returnPathParam,
  withFrameAncestors,
  openVersionPath,
} from "@diorama-server/core/content/content-hosts";
import type {
  ContentGrant,
  ContentGrantHolder,
  VersionRef,
} from "@diorama-server/core/content/content-store";
import { contentRequestLimit } from "@diorama-server/core/content/request-limit";
import { archiveFormat } from "@diorama-server/core/content/version-archive";
import { generateSecret, hashSecret } from "@diorama-server/core/crypto/secrets";
import type { DataStore } from "@diorama-server/core/data/data-store";
import {
  entryFile,
  filePathFrom,
  notFoundPage,
  reservedPathSegment,
} from "@diorama-server/core/dioramas/diorama-paths";
import type { HealthChecks } from "@diorama-server/core/http/health-checks";
import { typeId } from "@diorama-server/core/type-ids";
import { answerFailureWithoutLogging, logRequests } from "@diorama-server/logging/requests";
import { beginNonceParam, beginNonceSchema } from "@diorama-server/protocol/content-host";
import { frameAncestorParam, pageSandbox } from "@diorama-server/protocol/frame";
import {
  type FrameAncestors,
  frameAncestorsSchema,
  joinAncestors,
} from "@diorama-server/protocol/frame-ancestors";
import { scriptJson } from "@diorama-server/protocol/shell";
import { annotateSpan } from "@diorama-server/telemetry/spans";
import { traceRequests } from "@diorama-server/telemetry/trace-requests";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

import { agentLinkPage } from "./agent-link-page.ts";
import { assetBuildParam, type GetBrowserAssets } from "./browser-assets.ts";
import type { Config } from "./config.ts";
import { addDataRoutes } from "./data-routes.ts";
import {
  documentNavigation,
  fetchMetadataAllows,
  isSameOrigin,
  openedDirectly,
} from "./fetch-metadata.ts";
import type { GrantCookieSealer, IssuedGrant } from "./grant-cookie.ts";
import { createGrantLimiter } from "./grant-limiter.ts";
import {
  containmentHeaders,
  dioramaPagePolicy,
  frameAncestorsDirective,
  lockedDownPolicy,
  messagePagePolicy,
} from "./headers.ts";
import { logger } from "./logger.ts";
import { messagePage } from "./message-page.ts";
import { returnPathOf, withReturnPath } from "./paths.ts";
import type { RequestLimiter } from "./request-limiter.ts";
import { methodAllowed, notFound, refuseHead, serveBody, serveFile, servePage } from "./serve.ts";
import { addVersionsRoute } from "./versions-route.ts";
import { serveWebAppManifest } from "./web-app-manifest.ts";

export type DioramaHostEnv = {
  Bindings: PageHost;
  Variables: {
    frameAncestors: FrameAncestors | "*" | undefined;
    shows: "file" | "message" | undefined;
  };
};

/** A page opens one for each `onSnapshot`. */
const maxOpenStreams = { perPerson: 200, perDiorama: 50 };

/** Ancestors in a URL vouch for nothing: framing is only allowed, and the grant still decides. */
const ancestorsFromQuery = (c: Context) => {
  const { data: ancestors } = frameAncestorsSchema.safeParse(
    c.req.queries(frameAncestorParam) ?? [],
  );
  const { hostname } = new URL(c.req.url);
  const namesOwnHost = ancestors?.some((ancestor) => URL.parse(ancestor)?.hostname === hostname);
  return namesOwnHost ? undefined : ancestors;
};

const grantCookieName = "__Host-diorama-grant";
/** One per begin, so tabs framing the same diorama at once don't replace each other's secret. */
const bindingCookieName = (bindingHash: string) =>
  `__Host-diorama-binding-${bindingHash.slice(0, 16)}`;

const cookieOptions = {
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "None",
  partitioned: true,
} as const;

const issueBinding = (c: Context) => {
  const secret = generateSecret();
  const binding = hashSecret(secret);
  setCookie(c, bindingCookieName(binding), secret, {
    ...cookieOptions,
    maxAge: contentLifetimes.binding.total("seconds"),
  });
  return binding;
};

const isSameConnection = (one: ContentGrantHolder, other: ContentGrantHolder) =>
  one.kind === "oauth" && other.kind === "oauth" && one.oauthGrantId === other.oauthGrantId;

const isRenewalDue = ({ issuedAt }: IssuedGrant) =>
  Temporal.Instant.compare(
    issuedAt.add(contentLifetimes.grantBeforeRenewal),
    Temporal.Now.instant(),
  ) <= 0;

const cookiesRefused =
  "This browser didn't keep the sign-in for this page. Allow cookies for this site, or update the browser (Safari 26.2 or later).";

export const createContentApp = ({
  config,
  reader,
  grants,
  browserAssets,
  data,
  changes,
  healthChecks,
  requestLimiter,
}: {
  config: Config;
  reader: ContentReader;
  grants: GrantCookieSealer;
  browserAssets: GetBrowserAssets;
  data: DataStore;
  changes: ChangeFeed;
  healthChecks: HealthChecks;
  requestLimiter: RequestLimiter;
}) => {
  const hosts = createContentHosts(config);
  const pagePolicy = dioramaPagePolicy(config);

  /** Pages name the current build, so it's cached for good; any other build gets this one briefly. */
  const serveAsset = (name: "runtime" | "theme") => async (c: Context) => {
    const served = (await browserAssets())[name];
    c.header("cross-origin-resource-policy", "cross-origin");
    c.header("access-control-allow-origin", "*");
    c.header(
      "cache-control",
      c.req.query(assetBuildParam) === served.build
        ? "public, max-age=31536000, immutable"
        : "public, max-age=300",
    );
    return serveBody(c, {
      etag: served.etag,
      contentType: served.contentType,
      size: served.size,
      openBody: async () => served.bytes,
    });
  };

  // Each page loads many files, so only failures show by default.
  const logPageRequests = logRequests({ logger, successLevelOf: () => "debug" });
  const dioramaHost = new Hono<DioramaHostEnv>();
  dioramaHost.onError(answerFailureWithoutLogging);
  dioramaHost.use(traceRequests());
  dioramaHost.use(logPageRequests);
  dioramaHost.use(async (c, next) => {
    annotateSpan({ "diorama.id": typeId("dio", c.env.dioramaId) });
    await next();
  });

  dioramaHost.use(async (c, next) => {
    await next();
    // Back must not show an old or ended draft.
    if (c.env.kind === "draft" && !c.res.headers.has("cache-control")) {
      c.header("cache-control", "no-store");
    }
    const { shows, frameAncestors } = c.var;
    if (!c.res.headers.has("content-security-policy")) {
      c.header(
        "content-security-policy",
        shows === "file" && frameAncestors !== "*"
          ? pagePolicy(frameAncestors)
          : shows === "message"
            ? messagePagePolicy(frameAncestors)
            : lockedDownPolicy(frameAncestors),
      );
    }
    if (!c.res.headers.has("cross-origin-resource-policy")) {
      c.header("cross-origin-resource-policy", "same-origin");
    }
    for (const [name, value] of Object.entries(containmentHeaders)) c.header(name, value);
  });
  const grantFor = async (c: Context<DioramaHostEnv>) => {
    const cookie = getCookie(c, grantCookieName);
    return cookie === undefined ? undefined : grants.open(cookie);
  };

  dioramaHost.use(async (c, next) => {
    const grant = await grantFor(c);
    if (!grant) return next();
    const { success } = await requestLimiter.limit({ key: `${grant.userId}:${grant.dioramaId}` });
    if (success) return next();
    c.header("retry-after", String(contentRequestLimit.periodSeconds));
    return c.text("Too many requests", 429);
  });

  // Ahead of the file routes' method and fetch metadata checks: they check their own.
  const openStreams = createGrantLimiter(maxOpenStreams);
  addDataRoutes(dioramaHost, { reader, data, changes, openStreams, grantFor });
  addVersionsRoute(dioramaHost, { reader, changes, openStreams, grantFor });

  const setGrantCookie = async (c: Context, grant: IssuedGrant) => {
    setCookie(c, grantCookieName, await grants.seal(grant), {
      ...cookieOptions,
      maxAge: Math.ceil(Temporal.Now.instant().until(grant.expiresAt).total("seconds")),
    });
  };

  /** Chats on one site share the cookie, but hosts can give each chat's view its own origin. */
  const keepingOtherChats = async (
    c: Context<DioramaHostEnv>,
    grant: ContentGrant,
  ): Promise<ContentGrant> => {
    const current = await grantFor(c);
    return grant.frameAncestors &&
      current?.frameAncestors &&
      grantIsFor(current, c.env) &&
      isSameConnection(grant.heldBy, current.heldBy)
      ? { ...grant, frameAncestors: joinAncestors(grant.frameAncestors, current.frameAncestors) }
      : grant;
  };

  const startWith = async (
    c: Context<DioramaHostEnv>,
    { grant: redeemed, lifetime }: { grant: ContentGrant; lifetime: Temporal.Duration },
  ) => {
    const grant = await keepingOtherChats(c, redeemed);
    const issuedAt = Temporal.Now.instant();
    await setGrantCookie(c, { ...grant, issuedAt, expiresAt: issuedAt.add(lifetime) });
    // Browsers don't check frame-ancestors on redirects; it says who the page is for.
    c.set("frameAncestors", grant.frameAncestors);
    const start = withReturnPath(c, contentEndpoints.start);
    return c.redirect(
      grant.frameAncestors ? withFrameAncestors(start, grant.frameAncestors) : start,
      303,
    );
  };

  dioramaHost.post(contentEndpoints.bootstrap, async (c) => {
    c.header("cache-control", "no-store");
    // The page of the link sends this after a click. The diorama's own scripts can send it too.
    if (!isSameOrigin(c) || documentNavigation(c) !== "document") return notFound(c);
    const token = c.req.query("token");
    if (token === undefined) return notFound(c);
    const redeemed = await reader.redeemAgentLink(token, c.env);
    return redeemed ? startWith(c, redeemed) : notFound(c);
  });

  dioramaHost.use(methodAllowed);

  // Ahead of the fetch metadata check: the app is another site.
  dioramaHost.get(contentEndpoints.installManifest, async (c) => {
    c.header("cache-control", "no-store");
    const token = c.req.query("token");
    const app = token === undefined ? undefined : await reader.installableAppForToken(token, c.env);
    if (!app) return notFound(c);
    c.header("cross-origin-resource-policy", "cross-origin");
    return serveWebAppManifest(c, app, browserAssets);
  });

  dioramaHost.use(async (c, next) => {
    const authorization = c.req.header("authorization");
    if (authorization === undefined || !fromHttpClient(c.req.raw.headers)) {
      if (fetchMetadataAllows(c)) return next();
      const isLinkPreview =
        fromHttpClient(c.req.raw.headers) &&
        filePathFrom(new URL(c.req.url).pathname)?.endsWith(".html") === true;
      // Don't add the path: it can contain a token.
      return isLinkPreview ? c.redirect(config.appOrigin, 303) : notFound(c);
    }
    c.header("cache-control", "no-store");
    const token = bearerToken("download", authorization);
    if (token === undefined) return notFound(c);
    const { pathname } = new URL(c.req.url);
    // Download tokens are for one version, on its host.
    if (c.env.kind !== "version") return notFound(c);
    if (pathname === contentEndpoints.archive) {
      const archive = await reader.resolveDownloadArchive(token, c.env);
      if (!archive) return notFound(c);
      c.header("content-disposition", "attachment");
      return serveBody(c, {
        etag: `"${archiveFormat}-${archive.versionId}"`,
        contentType: "application/x-tar",
        size: archive.size,
        openBody: archive.openBody,
      });
    }
    const path = filePathFrom(pathname);
    if (path === undefined) return notFound(c);
    const resolved = await reader.resolveDownloadToken(token, c.env, path);
    return resolved ? serveFile(c, resolved) : notFound(c);
  });

  const viewerUrl = (c: Context, version: VersionRef) => {
    const url = new URL(openVersionPath(version), config.appOrigin);
    url.searchParams.set(returnPathParam, returnPathOf(c.req.url));
    return url.href;
  };

  const openThroughApp = (c: Context<DioramaHostEnv>) => {
    const binding = issueBinding(c);
    const path = c.env.kind === "draft" ? openDraftPath(c.env) : openPath(c.env.dioramaId);
    const url = new URL(path, config.appOrigin);
    url.searchParams.set(bindingHashParam, binding);
    url.searchParams.set(returnPathParam, returnPathOf(c.req.url));
    c.header("cache-control", "no-store");
    // Browsers apply the page's `form-action` to redirects, so a form on the page couldn't leave.
    if (c.req.header("sec-fetch-site") === "same-origin") {
      c.set("shows", "message");
      // Unlike a `Refresh` header, keeps the page's hash, as the redirect below does.
      return c.html(
        `<!doctype html><script>location.replace(${scriptJson(url.href)} + location.hash)</script>`,
      );
    }
    return c.redirect(url.href, 303);
  };

  for (const name of ["runtime", "theme"] as const) {
    dioramaHost.get(contentEndpoints[name], serveAsset(name));
  }

  dioramaHost.get(contentEndpoints.webAppManifest, async (c) => {
    const grant = await grantFor(c);
    const app = grant && (await reader.installableApp(grant, c.env));
    return app ? serveWebAppManifest(c, app, browserAssets) : notFound(c);
  });

  dioramaHost.get(contentEndpoints.begin, async (c) => {
    const headRefused = refuseHead(c);
    if (headRefused) return headRefused;
    // Every request sets a cookie: other frames in the partition mustn't flood the jar from
    // images or fetches.
    if (c.env.kind !== "version" || documentNavigation(c) !== "iframe") return notFound(c);
    const ancestors = ancestorsFromQuery(c);
    const nonce = beginNonceSchema.safeParse(c.req.query(beginNonceParam));
    if (!ancestors || !nonce.success) return notFound(c);
    // The shell's grants name only the app, so it can't be framed elsewhere.
    const inShell = ancestors.length === 1 && ancestors[0] === config.appOrigin;
    const inView =
      ancestors[0] === hosts.embedOrigin && ancestors.length >= 2 && ancestors[1] !== "file://";
    if (!inShell && !inView) return notFound(c);
    c.set("frameAncestors", ancestors);
    c.set("shows", "message");
    const binding = issueBinding(c);
    return messagePage(
      c,
      { type: "dioramas:binding", binding, nonce: nonce.data },
      ancestors[0],
      200,
      inView ? ancestors : undefined,
    );
  });

  dioramaHost.get(contentEndpoints.bootstrap, async (c) => {
    c.header("cache-control", "no-store");
    // Hono answers HEAD with GET handlers; a HEAD must not use up the single-use token.
    const headRefused = refuseHead(c);
    if (headRefused) return headRefused;
    const token = c.req.query("token");
    if (token === undefined) return notFound(c);
    const agentLink = await reader.findAgentLink(token, c.env);
    if (agentLink) {
      const current = await grantFor(c);
      const replacesAnotherPerson = current !== undefined && current.userId !== agentLink.userId;
      if (!openedDirectly(c) || replacesAnotherPerson) {
        return agentLinkPage(c, agentLink.userName, browserAssets);
      }
      const redeemed = await reader.redeemAgentLink(token, c.env);
      return redeemed ? startWith(c, redeemed) : notFound(c);
    }
    let bindingCookie: string | undefined;
    const exchanged = await reader.exchangeBootstrap(token, c.env, (bindingHash) => {
      bindingCookie = bindingCookieName(bindingHash);
      return getCookie(c, bindingCookie);
    });
    if (!exchanged) {
      // At top level nobody else can explain a missing binding cookie.
      const refused =
        c.env.kind !== "version" &&
        bindingCookie !== undefined &&
        getCookie(c, bindingCookie) === undefined;
      return refused ? c.text(cookiesRefused, 403) : notFound(c);
    }
    if (bindingCookie !== undefined) deleteCookie(c, bindingCookie, cookieOptions);
    return startWith(c, exchanged);
  });

  // A separate stop after the bootstrap, so a browser that refuses the cookie isn't sent back
  // to the app in a loop.
  dioramaHost.get(contentEndpoints.start, async (c) => {
    c.header("cache-control", "no-store");
    c.set("frameAncestors", ancestorsFromQuery(c));
    const grant = await grantFor(c);
    if (grant && grantIsFor(grant, c.env)) {
      return c.redirect(sameOriginPath(c.req.query(returnPathParam), c.req.url), 303);
    }
    return c.text(cookiesRefused, 403);
  });

  dioramaHost.on(["GET", "HEAD"], "*", async (c) => {
    const { pathname, search } = new URL(c.req.url);
    if (pathname.startsWith(`/${reservedPathSegment}/`)) return notFound(c);
    const filePath = filePathFrom(pathname);
    const path = filePath ?? notFoundPage;

    let grant = await grantFor(c);
    let resolved = grant && (await reader.resolve(grant, c.env, path));
    c.set("frameAncestors", grant?.frameAncestors);
    const navigation = documentNavigation(c);

    if (c.env.kind !== "version") {
      if (navigation === "document" && grant && isRenewalDue(grant)) return openThroughApp(c);
      // A page's own files keep its version; loading another page moves the grant to the current one.
      if (
        grant?.kind === "version" &&
        resolved?.currentVersionId !== undefined &&
        navigation === "document" &&
        resolved.currentVersionId !== grant.versionId
      ) {
        grant = { ...grant, versionId: resolved.currentVersionId };
        resolved = await reader.resolve(grant, c.env, path);
        await setGrantCookie(c, grant);
      }
      if (navigation === "document" && !resolved) return openThroughApp(c);
    }

    if (grant && resolved) {
      const pageOptions = {
        parentOrigin: grant.frameAncestors?.[0],
        installable: c.env.kind === "diorama",
        browserAssets,
      };
      if (filePath !== undefined) {
        if (resolved.served) {
          c.set("shows", "file");
          return servePage(c, resolved.served, pageOptions);
        }
        const directory = await reader.resolve(grant, c.env, `${filePath}/${entryFile}`);
        if (directory?.served) return c.redirect(`/${filePath}/${search}`, 307);
      }

      if (navigation === undefined) return notFound(c);
      const fallback = await reader.resolve(grant, c.env, notFoundPage);
      if (!fallback?.served) return notFound(c);
      c.set("shows", "file");
      return servePage(c, fallback.served, { ...pageOptions, status: 404 });
    }

    // Signing in again fixes a missing or expired grant and an ended app session.
    if (c.env.kind === "version" && navigation !== undefined) {
      if (navigation === "iframe") {
        // Without a grant nobody is known to be above: anyone may hear what they asked for.
        c.set("frameAncestors", grant?.frameAncestors ?? "*");
        c.set("shows", "message");
        return messagePage(
          c,
          { type: "dioramas:grant-required", path: returnPathOf(c.req.url) },
          grant?.frameAncestors?.[0] ?? "*",
          401,
        );
      }
      c.header("cache-control", "no-store");
      return c.redirect(viewerUrl(c, c.env), 303);
    }
    return notFound(c);
  });

  dioramaHost.notFound(notFound);

  const embedHost = new Hono();
  embedHost.onError(answerFailureWithoutLogging);
  embedHost.use(traceRequests());
  embedHost.use(logPageRequests);

  embedHost.use(async (c, next) => {
    await next();
    if (!c.res.headers.has("content-security-policy")) {
      c.header("content-security-policy", `sandbox ${pageSandbox()}; frame-ancestors 'none'`);
    }
    c.header("cross-origin-resource-policy", "cross-origin");
  });
  embedHost.use(methodAllowed);

  embedHost.get(contentEndpoints.frame, async (c) => {
    const ancestors = ancestorsFromQuery(c);
    if (!ancestors) return notFound(c);
    const { frame } = await browserAssets();
    c.header(
      "content-security-policy",
      [
        "default-src 'none'",
        `script-src ${frame.inlineScriptHashes.join(" ")}`,
        "style-src 'unsafe-inline'",
        `frame-src https://*.${config.contentUrl.host}`,
        `sandbox ${pageSandbox("allow-same-origin")}`,
        frameAncestorsDirective(ancestors),
      ].join("; "),
    );
    c.header("cache-control", "no-cache");
    return c.html(frame.html);
  });

  embedHost.notFound(notFound);

  // For other hosts only. On a diorama's host, these paths are the diorama's files.
  const hostless = new Hono();
  for (const [path, check] of Object.entries(healthChecks)) hostless.get(path, check);
  hostless.notFound(notFound);

  const app = new Hono();
  app.onError(async (error, c) => {
    logger.error("A request failed before it reached its host", { error });
    return answerFailureWithoutLogging(error, c);
  });

  app.use(async (c, next) => {
    await next();
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "no-referrer");
    c.header("origin-agent-cluster", "?1");
    if (!c.res.headers.has("cache-control")) c.header("cache-control", "private, no-cache");
  });

  app.all("*", async (c) => {
    const host = hosts.hostFrom(c.req.header("host"));
    if (host?.kind === "embed") return embedHost.fetch(c.req.raw);
    return host === undefined ? hostless.fetch(c.req.raw) : dioramaHost.fetch(c.req.raw, host);
  });

  return app;
};
