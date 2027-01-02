import type { StaticLogin } from "@diorama-server/core/config/hosted-providers";
import type { ServerSecrets } from "@diorama-server/core/crypto/keys";
import { generateSecret } from "@diorama-server/core/crypto/secrets";
import { z } from "zod";

import { createSealer } from "../auth/sealer.ts";
import { reviewProviderId, reviewSignInPath } from "../shared/shell.ts";

import type { UpstreamIdentityProvider, UpstreamLoginChecks } from "./upstream.ts";

export type StaticProviderSettings = { protocol: "static"; logins: readonly StaticLogin[] };

const configIssuer = "https://config.invalid";

export const reviewCallbackPath = "/auth/callback/review";

const codeTtl = Temporal.Duration.from({ minutes: 1 });

export const createPasswordProofs = (secrets: ServerSecrets) => {
  const sealer = createSealer(secrets, "review-sign-in", z.object({ username: z.string() }));
  return {
    issue: async ({ codeVerifier }: Pick<UpstreamLoginChecks, "codeVerifier">, username: string) =>
      sealer.seal(codeVerifier, { username }, codeTtl),
    read: async ({ codeVerifier }: Pick<UpstreamLoginChecks, "codeVerifier">, code: string) =>
      sealer.open(codeVerifier, code),
  };
};

export const createStaticProvider = (
  publicUrl: URL,
  { logins }: StaticProviderSettings,
  serverSecrets: ServerSecrets,
): UpstreamIdentityProvider => {
  const passwordProofs = createPasswordProofs(serverSecrets);
  return {
    id: reviewProviderId,
    name: "Reviewer login",
    callbackPath: reviewCallbackPath,
    isIssuerOf: ({ issuer, subject }) =>
      issuer === configIssuer && logins.some(({ username }) => username === subject),

    startLogin: async (state, { account }) => ({
      url: new URL(reviewSignInPath({ state }), publicUrl),
      checks: { codeVerifier: generateSecret(), offlineAccess: "not-requested", account },
    }),

    finishLogin: async (callbackUrl, checks) => {
      const code = await passwordProofs.read(checks, callbackUrl.searchParams.get("code") ?? "");
      const login =
        code.type === "opened"
          ? logins.find(({ username }) => username === code.payload.username)
          : undefined;
      if (!login) throw new Error("The reviewer sign-in's code isn't valid");
      const { username, email } = login;
      return {
        type: "signed-in",
        user: {
          identity: {
            issuer: configIssuer,
            subject: username,
            name: username,
            email,
            emailVerified: true,
            groups: [],
          },
          claims: {},
        },
      };
    },

    refresh: async () => ({ type: "refresh-token-refused" }),
  };
};
