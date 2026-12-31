import { type OrgMember, type SignedInMember, signInOf } from "@diorama-server/core/auth/principal";
import { sameOriginPath } from "@diorama-server/core/auth/same-origin-path";
import type { OrgSession, SessionStore } from "@diorama-server/core/auth/session-store";
import { generateSecret, hashSecret } from "@diorama-server/core/crypto/secrets";
import { returnPathSchema } from "@diorama-server/protocol/shell";
import { zValidator } from "@hono/zod-validator";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { defineMiddleware } from "hono/handler";
import { z } from "zod";

import type { Config } from "../config.ts";
import type { Pages } from "../http/pages.ts";
import type { Mode } from "../modes/mode.ts";
import {
  justSignedOutPath,
  providerSignInPath,
  signInAtProviderPath,
  signInPagePath,
  signInPath,
} from "../shared/shell.ts";

import { accessLifetime } from "./access-lifetime.ts";
import { browserLabel } from "./browser-label.ts";
import { cookiePolicy } from "./cookies.ts";
import type { SignInContinuation } from "./pending-login.ts";
import type { ProviderChecks } from "./provider-checks.ts";
import { isFromAnotherSite } from "./same-origin.ts";
import {
  providerUnavailable,
  type UpstreamLogin,
  type UpstreamSignInResult,
} from "./upstream-login.ts";

/** Only sign-in sets the cookie, but each use can extend the session. */
const longestCookieLifetime = Temporal.Duration.from({ hours: 400 * 24 });
const extendAfter = Temporal.Duration.from({ hours: 1 });
const providerCheckInterval = Temporal.Duration.from({ hours: 1 });

const accountChoiceSchema = z.enum(["any", "ask-which"]).default("any");

const signInPageQuerySchema = z.object({
  return_to: z.optional(returnPathSchema),
  account: accountChoiceSchema,
  signed_out: z.literal("true").optional().catch(undefined),
  account_deleted: z.literal("true").optional().catch(undefined),
});

const loginQuerySchema = z.object({
  return_to: z.optional(returnPathSchema),
  provider: z.string().optional(),
  account: accountChoiceSchema,
});

export type SignedInSession = OrgSession & { sessionIdHash: string };

export type SessionEnv = { Variables: SignedInSession };

export type OptionalSessionEnv = {
  Variables: { signedIn?: SignedInSession };
};

const signInFailed = (c: Context) => c.text("Signing in failed. Try again.", 502);

export const createBrowserSessions = ({
  config,
  sessions,
  providerChecks,
  upstreamLogin,
  pages,
  mode,
}: {
  config: Config;
  mode: Pick<Mode, "useExtendsAccess" | "signUp" | "accountDeletion">;
  sessions: SessionStore;
  providerChecks: ProviderChecks;
  upstreamLogin: UpstreamLogin;
  pages: Pages;
}) => {
  const cookies = cookiePolicy(config);
  const cookieName = cookies.name("session");

  const sessionIdHash = (c: Context) => {
    const id = getCookie(c, cookieName);
    return id === undefined ? undefined : hashSecret(id);
  };

  const getSession: SessionStore["getSession"] = async (idHash) => {
    const session = await sessions.getSession(idHash);
    if (!session) return undefined;
    const checkFrom = session.providerConfirmedAt.add(providerCheckInterval);
    const isCheckDue =
      session.canAskProvider && Temporal.Instant.compare(Temporal.Now.instant(), checkFrom) >= 0;
    if (!isCheckDue && (await providerChecks.isFromConfiguredProvider(session.principal)))
      return session;

    const standing = await providerChecks.check(session.principal, {
      confirmedWithin: providerCheckInterval,
    });
    switch (standing) {
      case "confirmed":
        return sessions.getSession(idHash);
      case "unverifiable":
      case "unavailable":
        return session;
      case "access-ended":
      case "unavailable-too-long":
        return undefined;
      default:
        return standing satisfies never;
    }
  };

  const liveSession = async (c: Context) => {
    const idHash = sessionIdHash(c);
    const session = idHash === undefined ? undefined : await getSession(idHash);
    if (idHash === undefined || !session) return undefined;

    const extendFrom = Temporal.Now.instant().add(accessLifetime).subtract(extendAfter);
    if (mode.useExtendsAccess && Temporal.Instant.compare(session.expiresAt, extendFrom) < 0) {
      await sessions.extendSession(idHash, accessLifetime);
    }
    return {
      idHash,
      principal: session.principal,
      orgRole: session.orgRole,
      signedInAt: session.signedInAt,
    };
  };

  const startSession = async (
    c: Context,
    member: SignedInMember,
  ): Promise<{ type: "started"; idHash: string } | { type: "access-ended-since-sign-in" }> => {
    const previousIdHash = sessionIdHash(c);
    if (previousIdHash !== undefined) await sessions.deleteSession(previousIdHash);

    const id = generateSecret();
    const idHash = hashSecret(id);
    const creation = await sessions.createSession(
      idHash,
      signInOf(member),
      accessLifetime,
      browserLabel(c.req.header("user-agent")),
    );
    switch (creation) {
      case "access-ended-since-sign-in":
        return { type: creation };
      case "created":
        setCookie(c, cookieName, id, {
          ...cookies.options,
          maxAge: (mode.useExtendsAccess ? longestCookieLifetime : accessLifetime).total("seconds"),
        });
        return { type: "started", idHash };
      default:
        return creation satisfies never;
    }
  };

  const startSessionUnlessOneIsLive = async (
    c: Context,
    member: SignedInMember,
  ): Promise<
    | { type: "started"; idHash: string }
    | { type: "already-live"; idHash: string; principal: OrgMember }
    | { type: "access-ended-since-sign-in" }
  > => {
    const current = await liveSession(c);
    return current
      ? { type: "already-live", idHash: current.idHash, principal: current.principal }
      : startSession(c, member);
  };

  const finishSignIn = async (
    c: Context,
    { returnTo }: Extract<SignInContinuation, { kind: "browser" }>,
    result: UpstreamSignInResult,
  ) => {
    if (result.outcome === "refused") return c.text("Signing in was cancelled.", 400);
    if (result.outcome === "not-admitted") {
      if (!(await liveSession(c))) deleteCookie(c, cookieName, cookies.options);
      return c.text(`This account can't sign in to ${result.orgName}.`, 403);
    }
    if (result.outcome === "failed") return signInFailed(c);

    const start = await startSession(c, result);
    switch (start.type) {
      case "access-ended-since-sign-in":
        return signInFailed(c);
      case "started":
        return c.redirect(returnTo, 303);
      default:
        return start satisfies never;
    }
  };

  const requireSession = (refuse: (c: Context) => Response) =>
    defineMiddleware<SessionEnv>(async (c, next) => {
      const session = await liveSession(c);
      if (!session) return refuse(c);
      c.set("principal", session.principal);
      c.set("orgRole", session.orgRole);
      c.set("sessionIdHash", session.idHash);
      return next();
    });

  const loadSession = defineMiddleware<OptionalSessionEnv>(async (c, next) => {
    const session = await liveSession(c);
    if (session) {
      c.set("signedIn", {
        principal: session.principal,
        orgRole: session.orgRole,
        sessionIdHash: session.idHash,
      });
    }
    return next();
  });

  const routes = new Hono();

  routes.get(
    signInPagePath,
    zValidator("query", signInPageQuerySchema, (result, c) =>
      result.success ? undefined : c.text("Invalid return_to.", 400),
    ),
    async (c) => {
      const {
        return_to: returnTo = "/",
        account,
        signed_out: signedOut,
        account_deleted: accountDeleted,
      } = c.req.valid("query");
      const session = await liveSession(c);
      if (session && account === "any") {
        return c.redirect(sameOriginPath(returnTo, config.publicUrl), 303);
      }
      const hasDeletedAccount =
        accountDeleted !== undefined && mode.accountDeletion === "offered" && !session;
      return pages.renderSignIn(c, {
        choices: upstreamLogin.choices(c, (id) => signInAtProviderPath(returnTo, id, account)),
        reason: hasDeletedAccount
          ? { type: "account-deleted" }
          : {
              type: signedOut === undefined ? "visiting" : "just-signed-out",
              signUp: mode.signUp,
            },
      });
    },
  );

  routes.get(
    providerSignInPath,
    zValidator("query", loginQuerySchema, (result, c) =>
      result.success ? undefined : c.text("Invalid return_to.", 400),
    ),
    async (c) => {
      const { return_to: returnTo = "/", provider: providerId, account } = c.req.valid("query");
      const beginning = await upstreamLogin.begin(
        c,
        { kind: "browser", returnTo: sameOriginPath(returnTo, config.publicUrl) },
        {
          providerId: isFromAnotherSite(c) ? undefined : providerId,
          account,
        },
      );
      switch (beginning.type) {
        case "redirect":
          return c.redirect(beginning.url, 303);
        case "request-too-long":
          return c.text("Invalid return_to.", 400);
        case "provider-unavailable":
          return providerUnavailable(c);
        case "choice-needed":
          return c.redirect(signInPath(returnTo, account), 303);
        default:
          return beginning satisfies never;
      }
    },
  );

  routes.post("/auth/logout", async (c) => {
    const idHash = sessionIdHash(c);
    if (idHash !== undefined) await sessions.deleteSession(idHash);
    deleteCookie(c, cookieName, cookies.options);
    return c.redirect(justSignedOutPath, 303);
  });

  return {
    routes,
    finishSignIn,
    requireSession,
    loadSession,
    getSession,
    liveSession,
    startSessionUnlessOneIsLive,
  };
};

export type BrowserSessions = ReturnType<typeof createBrowserSessions>;
