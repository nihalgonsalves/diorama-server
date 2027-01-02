import type { MemberStore, RecordedSignIn } from "@diorama-server/core/auth/member-store";
import type { ProviderAccount } from "@diorama-server/core/auth/principal";
import { generateSecret } from "@diorama-server/core/crypto/secrets";
import { zValidator } from "@hono/zod-validator";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";

import type { Config } from "../config.ts";
import { keepOpener } from "../http/security-headers.ts";
import { logger } from "../logger.ts";
import type { AdmissionDecision, Mode } from "../modes/mode.ts";
import { findIssuer, type IdentityProvider } from "../oauth/providers.ts";
import {
  isAccountPromptRefusal,
  isOfflineAccessRefusal,
  loggableUpstreamError,
  type UpstreamLoginChecks,
  type UpstreamLoginOptions,
  type UpstreamUser,
} from "../oauth/upstream.ts";

import { cookiePolicy } from "./cookies.ts";
import { createPendingLoginSealer, type SignInContinuation } from "./pending-login.ts";
import { createRefreshTokenSealer } from "./provider-checks.ts";

const loginTtl = Temporal.Duration.from({ minutes: 10 });
const lastProviderTtl = Temporal.Duration.from({ hours: 365 * 24 });

const callbackQuerySchema = z.object({
  state: z.string(),
  error: z.string().optional(),
});

type Identified = {
  outcome: "identified";
  user: UpstreamUser;
  identifiedAt: Temporal.Instant;
  refreshToken: string | undefined;
};

type NotIdentified = { outcome: "refused"; upstreamError: string } | { outcome: "failed" };

export type UpstreamConfirmationResult = Identified | NotIdentified;

export type UpstreamSignInResult =
  | ({ outcome: "signed-in" } & RecordedSignIn)
  | Extract<AdmissionDecision, { outcome: "not-admitted" }>
  | NotIdentified;

export type ProviderChoice = {
  id: string;
  name: string;
  url: string;
  use: "last-used" | "not-last-used";
};

export type SignInBeginning =
  | { type: "redirect"; url: string }
  | { type: "request-too-long" }
  | { type: "provider-unavailable" }
  | { type: "choice-needed" };

type ContinuationHandlers = {
  [Kind in SignInContinuation["kind"]]: (
    c: Context,
    continuation: Extract<SignInContinuation, { kind: Kind }>,
    result: Kind extends "confirm-account-deletion"
      ? UpstreamConfirmationResult
      : UpstreamSignInResult,
  ) => Promise<Response>;
};

const browserMismatch = (c: Context) =>
  c.text("This sign-in was started in another browser, or has expired.", 400);

export const providerUnavailable = (c: Context) =>
  c.text("The sign-in provider can't be reached. Try again later.", 503);

export const signInExpired = (c: Context) =>
  c.text("This sign-in has expired, or a newer one replaced it. Start again.", 400);

export const createUpstreamLogin = ({
  config,
  members,
  mode,
}: {
  config: Config;
  members: MemberStore;
  mode: Mode;
}) => {
  const pendingLogins = createPendingLoginSealer(config.serverSecrets);
  const refreshTokens = createRefreshTokenSealer(config.serverSecrets);
  const cookies = cookiePolicy(config);
  // One per browser, so repeated sign-ins replace each other instead of filling the Cookie header.
  const cookieName = cookies.name("login");
  const cookieOptions = { ...cookies.options, maxAge: loginTtl.total("seconds") };

  const lastProviderCookie = cookies.name("last-provider");
  const hasSeveralProviders = mode.providers.length > 1;

  const isProvider = (providerId: string | undefined) =>
    mode.providers.some(({ id }) => id === providerId);

  const choices = (c: Context, urlOf: (providerId: string) => string): ProviderChoice[] => {
    const lastUsedId = hasSeveralProviders ? getCookie(c, lastProviderCookie) : undefined;
    return mode.providers.map(({ id, name }) => ({
      id,
      name,
      url: urlOf(id),
      use: id === lastUsedId ? "last-used" : "not-last-used",
    }));
  };

  const beginAt = async (
    provider: IdentityProvider,
    c: Context,
    continuation: SignInContinuation,
    options: UpstreamLoginOptions,
  ): Promise<Exclude<SignInBeginning, { type: "choice-needed" }>> => {
    const loginId = generateSecret();
    const upstream = await provider.connect().catch(() => undefined);
    if (!upstream) return { type: "provider-unavailable" };
    const login = await upstream.startLogin(loginId, options);
    const sealing = await pendingLogins.seal(
      loginId,
      { providerId: provider.id, continuation, upstreamChecks: login.checks },
      loginTtl,
    );
    switch (sealing.type) {
      case "too-large-for-cookie":
        return { type: "request-too-long" };
      case "sealed":
        setCookie(c, cookieName, sealing.sealed, cookieOptions);
        return { type: "redirect", url: login.url.href };
      default:
        return sealing satisfies never;
    }
  };

  const begin = async (
    c: Context,
    continuation: SignInContinuation,
    {
      providerId,
      account,
    }: Pick<UpstreamLoginOptions, "account"> & { providerId: string | undefined },
  ): Promise<SignInBeginning> => {
    const provider = mode.providers.find(({ id }) => id === providerId);
    return provider
      ? beginAt(provider, c, continuation, { offlineAccess: "if-supported", account })
      : { type: "choice-needed" };
  };

  const providerNameOf = async (account: ProviderAccount) => {
    const issuer = await findIssuer(mode.providers, account);
    return issuer.type === "found" ? issuer.provider.name : undefined;
  };

  const identify = async (
    provider: IdentityProvider,
    callbackUrl: URL,
    checks: UpstreamLoginChecks & { state: string },
    upstreamError: string | undefined,
  ): Promise<
    | UpstreamConfirmationResult
    | { outcome: "option-refused"; optionsWithoutIt: UpstreamLoginOptions }
  > => {
    const options: UpstreamLoginOptions = {
      offlineAccess: checks.offlineAccess === "requested" ? "if-supported" : "never",
      account: checks.account,
    };
    const withoutOfflineAccess = {
      outcome: "option-refused",
      optionsWithoutIt: { ...options, offlineAccess: "never" },
    } as const;
    if (upstreamError !== undefined) {
      if (isOfflineAccessRefusal(checks, upstreamError)) return withoutOfflineAccess;
      return isAccountPromptRefusal(checks, upstreamError)
        ? { outcome: "option-refused", optionsWithoutIt: { ...options, account: "any" } }
        : { outcome: "refused", upstreamError };
    }
    const identifiedAt = await members.storeTimeNow();
    const finishLogin = async () => {
      const upstream = await provider.connect();
      return { ...(await upstream.finishLogin(callbackUrl, checks)), upstream };
    };
    const login = await finishLogin().catch((error: unknown) => {
      logger.error("Upstream sign-in failed", { error: loggableUpstreamError(error) });
      return undefined;
    });
    if (!login) return { outcome: "failed" };
    if (login.type === "offline-access-refused") return withoutOfflineAccess;
    const { user, refreshToken, upstream } = login;
    if (!upstream.isIssuerOf(user.identity)) {
      logger.error("A provider answered a sign-in with an account that it doesn't issue", {
        providerId: provider.id,
        issuer: user.identity.issuer,
      });
      return { outcome: "failed" };
    }
    return { outcome: "identified", user, identifiedAt, refreshToken };
  };

  const recordSignIn = async ({
    user,
    identifiedAt,
    refreshToken,
  }: Identified): Promise<UpstreamSignInResult> => {
    const decision = await mode.decideAdmission(user, "sign-in");
    if (decision.outcome === "not-admitted") {
      try {
        await members.endAccessFromEarlierSignIns(user.identity);
      } catch (error) {
        logger.error("Ending a refused account's access failed", { error });
        return { outcome: "failed" };
      }
      return decision;
    }
    const recorded = await members.recordSignIn({
      ...decision.member,
      signedInAt: identifiedAt,
      ...(refreshToken !== undefined && {
        sealedRefreshToken: await refreshTokens.seal(user.identity, refreshToken),
      }),
    });
    return { outcome: "signed-in", ...recorded };
  };

  const pendingLogin = async (c: Context, loginId: string) => {
    const sealed = getCookie(c, cookieName);
    return sealed === undefined ? undefined : pendingLogins.open(loginId, sealed);
  };

  const callbackRoutes = (handlers: ContinuationHandlers) => {
    const app = new Hono();

    for (const provider of mode.providers) {
      app.get(
        provider.callbackPath,
        keepOpener,
        zValidator("query", callbackQuerySchema, (result, c) =>
          result.success ? undefined : browserMismatch(c),
        ),
        async (c) => {
          const { state: loginId, error: upstreamError } = c.req.valid("query");
          if (getCookie(c, cookieName) === undefined) return browserMismatch(c);
          // The cookie stays when it doesn't open: it may belong to a newer sign-in.
          const login = await pendingLogin(c, loginId);
          if (login?.providerId !== provider.id) return signInExpired(c);
          deleteCookie(c, cookieName, cookieOptions);

          const callbackUrl = new URL(provider.callbackPath, config.publicUrl);
          callbackUrl.search = new URL(c.req.url).search;
          const identification = await identify(
            provider,
            callbackUrl,
            { ...login.upstreamChecks, state: loginId },
            upstreamError,
          );

          const { continuation } = login;
          if (identification.outcome === "option-refused") {
            const beginning = await beginAt(
              provider,
              c,
              continuation,
              identification.optionsWithoutIt,
            );
            switch (beginning.type) {
              case "redirect":
                return c.redirect(beginning.url, 303);
              case "request-too-long":
                return signInExpired(c);
              case "provider-unavailable":
                return providerUnavailable(c);
              default:
                return beginning satisfies never;
            }
          }
          if (continuation.kind === "confirm-account-deletion") {
            return handlers["confirm-account-deletion"](c, continuation, identification);
          }

          const result =
            identification.outcome === "identified"
              ? await recordSignIn(identification)
              : identification;
          if (hasSeveralProviders && result.outcome === "signed-in") {
            setCookie(c, lastProviderCookie, provider.id, {
              ...cookies.options,
              maxAge: lastProviderTtl.total("seconds"),
            });
          }
          return continuation.kind === "mcp"
            ? handlers.mcp(c, continuation, result)
            : handlers.browser(c, continuation, result);
        },
      );
    }

    return app;
  };

  return { begin, choices, isProvider, providerNameOf, pendingLogin, callbackRoutes };
};

export type UpstreamLogin = ReturnType<typeof createUpstreamLogin>;
