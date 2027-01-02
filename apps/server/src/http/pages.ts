import type { NotFound } from "@diorama-server/core/auth/authorization";
import type { RecordedSignIn } from "@diorama-server/core/auth/member-store";
import type { OrgMember, Principal } from "@diorama-server/core/auth/principal";
import type { OrgSession } from "@diorama-server/core/auth/session-store";
import { createContentHosts } from "@diorama-server/core/content/content-hosts";
import type { Org } from "@diorama-server/core/orgs/org-store";
import { withoutQueryValues } from "@diorama-server/storage-postgres/loggable-error";
import type { Context, MiddlewareHandler } from "hono";

import {
  builtAssetsPrefix,
  faviconPath,
  fullBleedPngIconPath,
  fullBleedSvgIconPath,
  manifestPath,
} from "../assets/paths.ts";
import type { SignInContinuation } from "../auth/pending-login.ts";
import type { OptionalSessionEnv } from "../auth/session.ts";
import type { ProviderChoice } from "../auth/upstream-login.ts";
import type { Config } from "../config.ts";
import type { Mode, SignUp } from "../modes/mode.ts";
import type { RecognisedClient } from "../oauth/recognised-clients.ts";
import type { ConnectedAppsData, SignedInBrowsersData } from "../routes/account-page.ts";
import type { ActivityData, FeedbackData, SpacesData } from "../routes/admin-page.ts";
import type { DeletedData } from "../routes/deleted-page.ts";
import type { IndexData, SpaceLibraryData } from "../routes/index-page.ts";
import type { InvitationData } from "../routes/invitation-page.ts";
import type { ShellData } from "../routes/shell.ts";
import type { ClientName } from "../shared/connected-apps.ts";
import { isDocsPath } from "../shared/docs.ts";
import { unsubscribedPath } from "../shared/invitations.ts";
import { type ReviewSignInProblem, reviewSignInPagePath, signInPagePath } from "../shared/shell.ts";
import { thumbnailPrefix } from "../shared/thumbnails.ts";

export type ConsentBrowser =
  | { type: "already-signed-in" }
  | { type: "just-signed-in" }
  | { type: "signed-in-as-another"; principal: OrgMember; provider: string | undefined };

export type ConsentProps = {
  consentId: string;
  client: ClientName;
  recognisedAs: RecognisedClient;
  returnsTo: { origin: string; isThisComputer: boolean };
  principal: OrgMember;
  provider: string | undefined;
  account: RecordedSignIn["account"];
  browser: ConsentBrowser;
};

export type SignInProps = {
  choices: ProviderChoice[];
  reason:
    | { type: "visiting" | "just-signed-out"; signUp: SignUp }
    | { type: "account-deleted" }
    | { type: "connecting"; client: ClientName };
};

export type ReviewSignInProps = {
  state: string;
  purpose: SignInContinuation["kind"];
  problem: ReviewSignInProblem | undefined;
};

export const consentPath = "/oauth/consent";
export const otherAccountPath = "/oauth/other-account";

type SignedIn = OptionalSessionEnv["Variables"]["signedIn"];

export type PageContext = {
  nonce: string;
  appName: string;
  publicUrl: URL;
  contentUrl: URL;
  mcpUrl: URL;
  sourceUrl: string;
  privacyUrl: string | undefined;
  termsUrl: string | undefined;
  legalNoticeUrl: string | undefined;
  version: string | undefined;
  deletedRetention: Temporal.Duration;
  signedIn: SignedIn;
  accountDeletion: Mode["accountDeletion"];
  orgKind: Mode["orgKind"];
  selfHostingDocsEnabled: boolean;
  feedbackEnabled: boolean;
  inspectorUrl: string | undefined;
  data: {
    index: IndexData;
    spaceLibrary: SpaceLibraryData;
    shell: ShellData;
    deleted: DeletedData;
    connectedApps: ConnectedAppsData;
    signedInBrowsers: SignedInBrowsersData;
    adminAccess: (session: OrgSession) => Promise<{ outcome: "allowed" } | NotFound>;
    spaces: SpacesData;
    activity: ActivityData;
    feedback: FeedbackData;
    invitation: InvitationData;
    unsubscribingEmail: (token: string) => Promise<string | undefined>;
    orgOf: (principal: Principal) => Promise<Org>;
  };
  consent: ConsentProps | undefined;
  signIn: SignInProps | undefined;
  reviewSignIn: ReviewSignInProps | undefined;
  isHomePage: boolean;
  /** For document responses only: client navigations show the page as it is. */
  respondWith: (status: 400) => void;
};

export type PageRenderer = {
  render: (request: Request) => Promise<Response | null>;
  assets?: MiddlewareHandler | undefined;
};

/**
 * Navigating on the client keeps the first document's policy, so pages share one. Only the docs
 * allow style attributes, for Fumadocs.
 */
const pagePolicy = (
  nonce: string,
  { frameSrc, imgSrc, manifestSrc }: { frameSrc: string; imgSrc: string; manifestSrc: string },
  { styleAttributes }: { styleAttributes: boolean },
) =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'${import.meta.env.DEV ? " 'unsafe-eval'" : ""}`,
    // Vite adds stylesheets as inline elements in development.
    `style-src 'self'${import.meta.env.DEV ? " 'unsafe-inline'" : ""}`,
    ...(styleAttributes ? ["style-src-attr 'unsafe-inline'"] : []),
    "font-src 'self'",
    `img-src ${imgSrc} data:`,
    `manifest-src ${manifestSrc}`,
    "connect-src 'self'",
    // Firefox and WebKit check a framed page's blob: downloads here, as navigations of its frame.
    `frame-src ${frameSrc} blob:`,
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

const isDocument = (response: Response) =>
  response.headers.get("content-type")?.startsWith("text/html") === true;

/** Waku logs a page's errors itself, unchanged. */
const throwingLoggable =
  <Args extends unknown[], Result>(read: (...args: Args) => Promise<Result>) =>
  async (...args: Args): Promise<Result> => {
    try {
      return await read(...args);
    } catch (error) {
      throw withoutQueryValues(error);
    }
  };

const pageAt = (c: Context, path: string) =>
  new Request(new URL(path, c.req.url), { headers: c.req.raw.headers });

export const createPages = ({
  config,
  mode,
  renderer,
  data,
}: {
  config: Config;
  mode: Pick<Mode, "accountDeletion" | "orgKind">;
  renderer: PageRenderer;
  data: PageContext["data"];
}) => {
  const { anyDioramaOrigin } = createContentHosts(config);
  const sources = {
    frameSrc: anyDioramaOrigin,
    imgSrc: [
      thumbnailPrefix,
      faviconPath,
      fullBleedPngIconPath,
      fullBleedSvgIconPath,
      builtAssetsPrefix,
      ...(import.meta.env.DEV ? ["/src/assets/"] : []),
    ]
      .map((path) => new URL(path, config.publicUrl).href)
      .join(" "),
    manifestSrc: `${new URL(manifestPath, config.publicUrl).href} ${anyDioramaOrigin}`,
  };
  const loggableData: PageContext["data"] = {
    index: throwingLoggable(data.index),
    spaceLibrary: throwingLoggable(data.spaceLibrary),
    shell: throwingLoggable(data.shell),
    deleted: throwingLoggable(data.deleted),
    connectedApps: throwingLoggable(data.connectedApps),
    signedInBrowsers: throwingLoggable(data.signedInBrowsers),
    adminAccess: throwingLoggable(data.adminAccess),
    spaces: throwingLoggable(data.spaces),
    activity: throwingLoggable(data.activity),
    feedback: throwingLoggable(data.feedback),
    invitation: throwingLoggable(data.invitation),
    unsubscribingEmail: throwingLoggable(data.unsubscribingEmail),
    orgOf: throwingLoggable(data.orgOf),
  };

  const render = async (
    c: Context,
    request: Request,
    {
      signedIn,
      consent,
      signIn,
      reviewSignIn,
      isHomePage = false,
    }: {
      signedIn: SignedIn;
      consent?: ConsentProps;
      signIn?: SignInProps;
      reviewSignIn?: ReviewSignInProps;
      isHomePage?: boolean;
    },
  ) => {
    const nonce = crypto.getRandomValues(new Uint8Array(18)).toBase64();
    let documentStatus: 400 | undefined;
    c.set("page", {
      nonce,
      appName: config.appName,
      publicUrl: config.publicUrl,
      contentUrl: config.contentUrl,
      mcpUrl: config.mcpUrl,
      sourceUrl: config.sourceUrl,
      privacyUrl: config.privacyUrl,
      termsUrl: config.termsUrl,
      legalNoticeUrl: config.legalNoticeUrl,
      version: config.telemetry.serviceVersion,
      deletedRetention: config.deletedRetention,
      signedIn,
      accountDeletion: mode.accountDeletion,
      orgKind: mode.orgKind,
      selfHostingDocsEnabled: config.selfHostingDocsEnabled,
      feedbackEnabled: config.feedbackEnabled,
      inspectorUrl: config.nodeEnv === "development" ? "http://localhost:6274" : undefined,
      data: loggableData,
      consent,
      signIn,
      reviewSignIn,
      isHomePage,
      respondWith: (status) => {
        documentStatus = status;
      },
    });

    const rendered = await renderer.render(request);
    if (!rendered) return c.notFound();

    // Pages set their status as they render, which Waku finishes before it returns the document.
    const status =
      documentStatus !== undefined && rendered.status === 200 && isDocument(rendered)
        ? documentStatus
        : rendered.status;
    const headers = new Headers(rendered.headers);
    headers.set("cache-control", "no-store");
    // A missing docs page shows the app's own 404 page.
    const styleAttributes = status === 200 && isDocsPath(new URL(request.url).pathname);
    headers.set("content-security-policy", pagePolicy(nonce, sources, { styleAttributes }));
    // Through the context, for the cookies routes set before rendering.
    return c.newResponse(rendered.body, new Response(null, { status, headers }));
  };

  return {
    render: async (c: Context, signedIn: SignedIn) => render(c, c.req.raw, { signedIn }),
    renderHome: async (c: Context) =>
      render(c, c.req.raw, { signedIn: undefined, isHomePage: true }),
    renderConsent: async (c: Context, consent: ConsentProps) =>
      render(c, pageAt(c, consentPath), { signedIn: undefined, consent }),
    renderSignIn: async (c: Context, signIn: SignInProps) =>
      render(c, pageAt(c, signInPagePath), { signedIn: undefined, signIn }),
    renderReviewSignIn: async (c: Context, reviewSignIn: ReviewSignInProps) =>
      render(c, pageAt(c, reviewSignInPagePath), { signedIn: undefined, reviewSignIn }),
    renderUnsubscribed: async (c: Context) =>
      render(c, pageAt(c, unsubscribedPath), { signedIn: undefined }),
  };
};

export type Pages = ReturnType<typeof createPages>;
