import type { OAuthStore, UserAuthorization } from "@diorama-server/core/auth/oauth-store";
import { generateSecret, hashSecret } from "@diorama-server/core/crypto/secrets";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

import { cookiePolicy } from "../auth/cookies.ts";
import type { Config } from "../config.ts";

const ttl = Temporal.Duration.from({ minutes: 10 });
const maxPerUser = 10;
const maxPerBrowser = 10;

export const createPendingConsents = ({ config, store }: { config: Config; store: OAuthStore }) => {
  const cookies = cookiePolicy(config);
  const cookieNamePrefix = cookies.name("consent-");
  const cookieName = (consentId: string) => `${cookieNamePrefix}${consentId}`;
  const cookieOptions = { ...cookies.options, maxAge: ttl.total("seconds") };

  const idsInBrowser = (c: Context) =>
    Object.keys(getCookie(c))
      .filter((name) => name.startsWith(cookieNamePrefix))
      .map((name) => name.slice(cookieNamePrefix.length));

  const forget = (c: Context, consentId: string) =>
    deleteCookie(c, cookieName(consentId), cookieOptions);

  const open = async (
    c: Context,
    sessionIdHash: string,
    authorization: UserAuthorization,
  ): Promise<
    | { type: "opened"; consentId: string }
    | { type: "access-ended-since-sign-in" }
    | { type: "session-ended" }
  > => {
    const consentId = generateSecret();
    const saving = await store.savePendingConsent(
      { idHash: hashSecret(consentId), sessionIdHash },
      authorization,
      { ttl, maxPerUser },
    );
    switch (saving) {
      case "access-ended-since-sign-in":
      case "session-ended":
        return { type: saving };
      case "saved":
        // Browsers send older cookies first.
        for (const olderId of idsInBrowser(c).slice(0, 1 - maxPerBrowser)) forget(c, olderId);
        setCookie(c, cookieName(consentId), "1", cookieOptions);
        return { type: "opened", consentId };
      default:
        return saving satisfies never;
    }
  };

  const take = async (
    c: Context,
    consentId: string,
  ): Promise<
    | { type: "taken"; authorization: UserAuthorization }
    | { type: "not-from-this-browser" }
    | { type: "expired" }
  > => {
    if (!idsInBrowser(c).includes(consentId)) return { type: "not-from-this-browser" };
    forget(c, consentId);
    const authorization = await store.takePendingConsent(hashSecret(consentId));
    return authorization ? { type: "taken", authorization } : { type: "expired" };
  };

  return { open, take };
};

export type PendingConsents = ReturnType<typeof createPendingConsents>;
