import { maxReturnPathLength, returnPathSchema, scriptJson } from "@diorama-server/protocol/shell";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { html, raw } from "hono/html";
import { z } from "zod";

import { pageSignInPath, signInPath } from "../shared/shell.ts";

/**
 * Servers never see a URL's fragment, and the identity provider's form loses it. Browsers keep it
 * over the redirect to this page, which moves it into `return_to`.
 */
const signInWithFragment = (returnTo: string) => `
const page = ${scriptJson(returnTo)};
const withFragment = page + location.hash;
const returnTo = withFragment.length > ${maxReturnPathLength} ? page : withFragment;
location.replace("/auth/login?" + new URLSearchParams({ return_to: returnTo }));
`;

export const createSignInPage = () =>
  new Hono().get(
    pageSignInPath,
    zValidator("query", z.object({ return_to: returnPathSchema }), (result, c) =>
      result.success ? undefined : c.text("Invalid return_to.", 400),
    ),
    async (c) => {
      const { return_to: returnTo } = c.req.valid("query");
      const nonce = crypto.getRandomValues(new Uint8Array(18)).toBase64();
      c.header("cache-control", "no-store");
      c.header(
        "content-security-policy",
        `default-src 'none'; img-src data:; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
      );
      return c.html(
        html`<!doctype html>
          <html lang="en">
            <head>
              <meta charset="utf-8" />
              <title>Signing in</title>
              <link rel="icon" href="data:," />
              <script nonce="${nonce}">
                ${raw(signInWithFragment(returnTo))};
              </script>
            </head>
            <body>
              <noscript><a href="${signInPath(returnTo)}">Sign in</a></noscript>
            </body>
          </html>`,
      );
    },
  );
