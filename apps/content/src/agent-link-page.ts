import { inQuotes } from "@diorama-server/core/auth/display-names";
import { contentLifetimes } from "@diorama-server/core/content/content-access";
import type { Context } from "hono";
import { html, raw } from "hono/html";

import type { GetBrowserAssets } from "./browser-assets.ts";

// Unlike the app's own guard, it doesn't need focus to start: an agent's browser can work in the background.
const script = `
const button = document.querySelector("button");
let timer;
const wait = () => {
  button.disabled = true;
  clearTimeout(timer);
  timer = setTimeout(() => { button.disabled = false; }, 1000);
};
const waitAgain = () => { if (button.disabled) wait(); };
addEventListener("pageshow", wait);
addEventListener("focus", wait);
document.addEventListener("visibilitychange", wait);
addEventListener("pointerdown", waitAgain);
addEventListener("keydown", waitAgain);
document.querySelector("form").addEventListener("submit", () => {
  clearTimeout(timer);
  button.disabled = true;
});
`;

const style = `
body {
  max-width: 28rem;
  margin: 0 auto;
  padding: 3rem 1.5rem;
  background: var(--color-background-primary);
  color: var(--color-text-primary);
  font-family: var(--font-sans);
  font-size: var(--font-text-md-size);
  line-height: var(--font-text-md-line-height);
  overflow-wrap: anywhere;
}
h1 {
  font-size: var(--font-heading-md-size);
  line-height: var(--font-heading-md-line-height);
}
button {
  padding: 0.5rem 1rem;
  border: 0;
  border-radius: var(--border-radius-md);
  background: var(--color-background-inverse);
  color: var(--color-text-inverse);
  font: inherit;
}
button:disabled {
  background: var(--color-background-disabled);
  color: var(--color-text-disabled);
}
`;

export const agentLinkPage = async (
  c: Context,
  userName: string | null,
  browserAssets: GetBrowserAssets,
) => {
  const { theme } = await browserAssets();
  const account = userName === null ? "an account without a name" : inQuotes(userName);
  const minutes = contentLifetimes.agentGrant.total("minutes");
  const nonce = crypto.getRandomValues(new Uint8Array(18)).toBase64();
  c.header(
    "content-security-policy",
    [
      "default-src 'none'",
      `script-src 'nonce-${nonce}'`,
      `style-src 'self' 'nonce-${nonce}'`,
      "base-uri 'none'",
      "form-action 'self'",
      "sandbox allow-scripts allow-same-origin allow-forms",
      "frame-ancestors 'none'",
    ].join("; "),
  );
  return c.html(
    html`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width" />
          <title>Open as an AI agent?</title>
          <link rel="stylesheet" href="${theme.src}" />
          <style nonce="${nonce}">
            ${raw(style)}
          </style>
        </head>
        <body>
          <main>
            <h1>Open this page as the AI agent of <bdi>${account}</bdi>?</h1>
            <p>
              This link is only for the browser of that agent. For ${minutes} minutes, everything
              done here counts as done by <bdi>${account}</bdi>, who can see what is saved.
            </p>
            <p>
              If you aren’t that agent, close this page. The account can belong to somebody else,
              even if it has your name.
            </p>
            <form method="post">
              <button disabled>Open as the agent of <bdi>${account}</bdi></button>
            </form>
          </main>
          <script nonce="${nonce}">
            ${raw(script)};
          </script>
        </body>
      </html>`,
  );
};
