import { defineConfig, devices } from "@playwright/test";

import { composeEnvironment, stackNames } from "./src/stack-checkout.ts";
import { stacks, storage } from "./src/stack.ts";

const browsers = [
  ["chromium", "Desktop Chrome"],
  ["firefox", "Desktop Firefox"],
  ["webkit", "Desktop Safari"],
] as const;

/** These test the app's own logic, which doesn't depend on the browser. */
const chromiumOnly = [
  "account",
  "admin",
  "deletion",
  "diorama-menu",
  "docs",
  "drafts",
  "installable",
  "link-previews",
  "mcp-apps",
  "telemetry",
  "version-history",
].map((name) => `${name}.spec.ts`);

/** Playwright's WebKit for Linux keeps no cookies in cross-site frames, which dioramas need. */
const framedPageTests = [
  "comments",
  "data",
  "failed-navigation",
  "framed-pages",
  "new-versions",
  "page-hash",
  "page-policy",
  "page-screen",
  "sample-pages",
  "shell",
  "view",
].map((name) => `${name}.spec.ts`);

const skipsFramedPages = (browser: string) => browser === "webkit" && process.platform === "linux";

const workers = stackNames.map((name) => ({
  name: `${name}-workers`,
  command: `node src/workers.ts ${name}`,
  // Also makes the app create its org, which the single stack's setup adds people to.
  url: `http://localhost:${composeEnvironment(name).E2E_WORKERS_PORT}/.well-known/oauth-authorization-server`,
  timeout: 120_000,
  reuseExistingServer: process.env["CI"] === undefined,
  gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 } as const,
}));

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: process.env["CI"] !== undefined,
  retries: process.env["CI"] === undefined ? 0 : 1,
  globalTimeout:
    process.env["CI"] === undefined
      ? 0
      : Temporal.Duration.from({ minutes: 15 }).total("milliseconds"),
  maxFailures: process.env["CI"] === undefined ? 0 : 10,
  reporter: process.env["CI"] === undefined ? "list" : [["list"], ["html", { open: "never" }]],
  use: {
    // The stacks' certificates come from Caddy's local CAs, which the browsers don't trust.
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
  },
  // Under Wrangler, a page that closes keeps its places in a person's 50 streams for about 15 s.
  ...(storage === "workers" && { workers: 2 }),
  webServer: storage === "workers" ? workers : [],
  // Each stack starts in a setup project, so only the stacks of the projects that run start.
  projects: [
    { name: "single-stack", testMatch: "single.setup.ts" },
    ...browsers.map(([name, device]) => ({
      name,
      testDir: "tests/single",
      testIgnore: [
        ...(name === "chromium" ? [] : chromiumOnly),
        ...(skipsFramedPages(name) ? framedPageTests : []),
      ],
      grepInvert: skipsFramedPages(name) ? /@framed-page/ : [],
      dependencies: ["single-stack"],
      use: { ...devices[device], baseURL: stacks.single.appUrl.href },
    })),
    { name: "hosted-stack", testMatch: "hosted.setup.ts" },
    {
      name: "hosted",
      testDir: "tests/hosted",
      dependencies: ["hosted-stack"],
      use: { ...devices["Desktop Chrome"], baseURL: stacks.hosted.appUrl.href },
    },
  ],
});
