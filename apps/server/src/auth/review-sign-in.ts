import type { StaticLogin } from "@diorama-server/core/config/hosted-providers";
import { hashSecret, secretsEqual } from "@diorama-server/core/crypto/secrets";
import { createInMemoryRateLimiter } from "@diorama-server/core/rate-limiter";
import { zValidator } from "@hono/zod-validator";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";

import type { Config } from "../config.ts";
import type { Pages } from "../http/pages.ts";
import { keepOpener } from "../http/security-headers.ts";
import { createPasswordProofs, reviewCallbackPath } from "../oauth/static-provider.ts";
import {
  reviewProviderId,
  reviewSignInPagePath,
  reviewSignInPath,
  reviewSignInProblems,
} from "../shared/shell.ts";

import { signInExpired, type UpstreamLogin } from "./upstream-login.ts";

const attemptLimit = { count: 10, per: Temporal.Duration.from({ minutes: 1 }) };
const maxBodyBytes = 4 * 1024;

const pageQuerySchema = z.object({
  state: z.string(),
  problem: z.enum(reviewSignInProblems).optional().catch(undefined),
});

const formSchema = z.object({ state: z.string(), username: z.string(), password: z.string() });

export const createReviewSignIn = ({
  config,
  logins,
  upstreamLogin,
  pages,
  requesterKey,
}: {
  config: Config;
  logins: readonly StaticLogin[];
  upstreamLogin: UpstreamLogin;
  pages: Pages;
  requesterKey: (c: Context) => string;
}) => {
  const passwordProofs = createPasswordProofs(config.serverSecrets);
  const attempts = createInMemoryRateLimiter(attemptLimit);

  const pendingReviewLogin = async (c: Context, state: string) => {
    const login = await upstreamLogin.pendingLogin(c, state);
    return login?.providerId === reviewProviderId ? login : undefined;
  };

  const app = new Hono();
  app.use(reviewSignInPagePath, keepOpener);

  app.get(
    reviewSignInPagePath,
    zValidator("query", pageQuerySchema, (result, c) =>
      result.success ? undefined : signInExpired(c),
    ),
    async (c) => {
      const { state, problem } = c.req.valid("query");
      const login = await pendingReviewLogin(c, state);
      if (!login) return signInExpired(c);
      return pages.renderReviewSignIn(c, { state, problem, purpose: login.continuation.kind });
    },
  );

  app.post(
    reviewSignInPagePath,
    bodyLimit({ maxSize: maxBodyBytes }),
    zValidator("form", formSchema, (result, c) => (result.success ? undefined : signInExpired(c))),
    async (c) => {
      const { state, username, password } = c.req.valid("form");
      const login = await pendingReviewLogin(c, state);
      if (!login) return signInExpired(c);
      if (attempts.take(requesterKey(c)) === "rate-limited") {
        return c.redirect(reviewSignInPath({ state, problem: "too-many-attempts" }), 303);
      }
      const expected = logins.find((candidate) => candidate.username === username);
      if (!expected || !secretsEqual(hashSecret(expected.password), hashSecret(password))) {
        return c.redirect(reviewSignInPath({ state, problem: "wrong-login" }), 303);
      }
      const callback = new URL(reviewCallbackPath, config.publicUrl);
      callback.searchParams.set("state", state);
      callback.searchParams.set("code", await passwordProofs.issue(login.upstreamChecks, username));
      // Do not redirect here. Browsers apply the form page's `form-action` to each later redirect,
      // which can go to a diorama's origin or to an MCP client.
      c.header("cache-control", "no-store");
      c.header("refresh", `0; url=${callback.href}`);
      return c.html("<!doctype html><title>Signing in…</title>");
    },
  );

  return app;
};
