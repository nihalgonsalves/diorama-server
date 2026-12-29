import * as oidc from "openid-client";
import { z } from "zod";

import {
  upstreamRequestTimeout,
  type UpstreamIdentityProvider,
  type UpstreamUser,
} from "./upstream.ts";

export type GitHubProviderSettings = {
  protocol: "github";
  webUrl: URL;
  apiUrl: URL;
  clientId: string;
  clientSecret: string;
};

export const githubIssuer = "https://github.com/login/oauth";

const githubIdentity = {
  id: "github",
  name: "GitHub",
  callbackPath: "/auth/callback/github",
};

const apiVersion = "2026-03-10";

const userSchema = z.object({ id: z.int().positive(), login: z.string().min(1) });

const emailsSchema = z.array(
  z.object({
    email: z.email().optional().catch(undefined),
    primary: z.boolean(),
    verified: z.boolean(),
  }),
);

export const createGitHubProvider = (
  publicUrl: URL,
  { webUrl, apiUrl, clientId, clientSecret }: GitHubProviderSettings,
): UpstreamIdentityProvider => {
  const redirectUri = new URL(githubIdentity.callbackPath, publicUrl).href;
  const oauth = new oidc.Configuration(
    {
      issuer: githubIssuer,
      authorization_endpoint: new URL("/login/oauth/authorize", webUrl).href,
      token_endpoint: new URL("/login/oauth/access_token", webUrl).href,
    },
    clientId,
    clientSecret,
  );
  oauth.timeout = upstreamRequestTimeout.total("seconds");
  if (webUrl.protocol === "http:") {
    // oxlint-disable-next-line typescript/no-deprecated -- deprecated only as a warning; needed for a plain-HTTP fake
    oidc.allowInsecureRequests(oauth);
  }

  const ask = async (path: string, accessToken: string) =>
    fetch(new URL(path, apiUrl), {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${accessToken}`,
        "user-agent": "diorama-server",
        "x-github-api-version": apiVersion,
      },
      redirect: "error",
      signal: AbortSignal.timeout(upstreamRequestTimeout.total("milliseconds")),
    });

  const accountOf = async (accessToken: string) => {
    const response = await ask("/user", accessToken);
    if (!response.ok) throw new Error(`GitHub answered /user with ${response.status}`);
    return userSchema.parse(await response.json());
  };

  const verifiedPrimaryEmailOf = async (accessToken: string) => {
    const response = await ask("/user/emails?per_page=100", accessToken);
    // People can take the email scope away, and must still be able to sign in.
    if (response.status === 403 || response.status === 404) return undefined;
    if (!response.ok) throw new Error(`GitHub answered /user/emails with ${response.status}`);
    const emails = emailsSchema.parse(await response.json());
    return emails.find(({ primary, verified }) => primary && verified)?.email;
  };

  const userOf = async (accessToken: string): Promise<UpstreamUser> => {
    const [account, email] = await Promise.all([
      accountOf(accessToken),
      verifiedPrimaryEmailOf(accessToken),
    ]);
    return {
      identity: {
        issuer: githubIssuer,
        subject: String(account.id),
        name: account.login,
        email,
        emailVerified: email !== undefined,
        groups: [],
      },
      claims: {},
    };
  };

  return {
    ...githubIdentity,
    isIssuerOf: ({ issuer }) => issuer === githubIssuer,

    startLogin: async (state, options) => {
      const codeVerifier = oidc.randomPKCECodeVerifier();
      const url = oidc.buildAuthorizationUrl(oauth, {
        redirect_uri: redirectUri,
        scope: "user:email",
        state,
        code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: "S256",
        ...(options.account === "ask-which" && { prompt: "select_account" }),
      });
      return {
        url,
        checks: {
          codeVerifier,
          offlineAccess: "not-requested",
          account: options.account,
        },
      };
    },

    finishLogin: async (callbackUrl, checks) => {
      const tokens = await oidc.authorizationCodeGrant(oauth, callbackUrl, {
        expectedState: checks.state,
        pkceCodeVerifier: checks.codeVerifier,
      });
      return { type: "signed-in", user: await userOf(tokens.access_token) };
    },

    refresh: async () => ({ type: "refresh-token-refused" }),
  };
};
