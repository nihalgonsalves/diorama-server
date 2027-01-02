import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { frontConfig, wranglerConfigs } from "@diorama-server/workers/wrangler-configs";
import { writeConfigs } from "@diorama-server/workers/write-configs";
import { z } from "zod";

import { appName } from "./app-name.ts";
import { reviewLogin } from "./review-login.ts";
import {
  composeEnvironment,
  localDatabaseId,
  projects,
  type StackName,
  stackNames,
} from "./stack-checkout.ts";
import { orgSlug, stacks } from "./stack.ts";

const [stackName] = z.tuple([z.enum(stackNames).default("single")]).parse(process.argv.slice(2, 3));
const { appUrl, issuerUrl, githubUrl, ports, generatedDir } = stacks[stackName];
const environment = composeEnvironment(stackName);
const namePrefix = projects[stackName].name;

type AppSettings = {
  settings: Record<string, string>;
  secrets: Record<string, string>;
};

const appSettings: Record<StackName, AppSettings> = {
  single: {
    settings: {
      ORG_MODE: "single",
      APP_NAME: appName,
      FEEDBACK_ENABLED: "true",
      ORG_NAME: "Diorama E2E",
      ORG_SLUG: orgSlug,
      ORG_GROUP: "staff",
      ORG_ADMIN_CLAIM: "groups",
      ORG_ADMIN_VALUES: '["admins"]',
      OIDC_ISSUER: issuerUrl.href,
      OIDC_CLIENT_ID: "diorama-e2e",
    },
    secrets: { OIDC_CLIENT_SECRET: "diorama-e2e-secret" },
  },
  hosted: {
    settings: {
      ORG_MODE: "hosted",
      SELF_HOSTING_DOCS_ENABLED: "true",
      EMAIL_FROM: "dioramas@example.com",
    },
    secrets: {
      HOSTED_PROVIDER_CONFIG: JSON.stringify([
        {
          type: "google",
          clientId: "diorama-e2e",
          clientSecret: "diorama-e2e-secret",
          replacementUrl: issuerUrl.href,
        },
        {
          type: "github",
          clientId: "diorama-e2e",
          clientSecret: "diorama-e2e-secret",
          replacementUrl: githubUrl.href,
        },
        { type: "static", logins: [reviewLogin] },
      ]),
    },
  },
};
const { settings, secrets } = appSettings[stackName];

const configs = wranglerConfigs({
  namePrefix,
  appUrl: appUrl.origin,
  contentUrl: `https://content.localhost:${ports.content}`,
  contentZone: "content.localhost",
  databaseId: localDatabaseId,
  objectLocation: "weur",
  files: { bucket: "diorama" },
  pageSources: "{}",
  oauthRequestsPerMinute: 300,
  oauthRateLimitNamespace: "1001",
  contentRateLimitNamespace: "1002",
  appSettings: {
    ...settings,
    OIDC_ALLOW_INSECURE_HTTP: "true",
    // Off: every test signs in from the same address.
    OAUTH_RATE_LIMIT_PER_MINUTE: "0",
  },
});

const { app, content, storage } = configs;
const { secrets: _appSecrets, routes: _appRoutes, ...localApp } = app;
const { secrets: _contentSecrets, routes: _contentRoutes, ...localContent } = content;

const directory = fileURLToPath(new URL("workers/", generatedDir));
const state = path.join(directory, "state");
await rm(state, { recursive: true, force: true });
await writeConfigs(directory, {
  storage,
  app: {
    ...localApp,
    vars: {
      ...app.vars,
      NODE_ENV: "test",
      SERVER_SECRET: "diorama-e2e-server-secret-not-for-production",
      ...secrets,
    },
  },
  content: {
    ...localContent,
    vars: {
      ...content.vars,
      NODE_ENV: "test",
      CONTENT_SECRET: "diorama-e2e-content-secret-not-for-production",
    },
  },
  front: {
    ...frontConfig(
      `${namePrefix}-front`,
      fileURLToPath(new URL("../workers/front.ts", import.meta.url)),
    ),
    services: [
      { binding: "APP", service: `${namePrefix}-app` },
      { binding: "CONTENT", service: `${namePrefix}-content` },
    ],
  },
});

const wranglerPackage = createRequire(
  import.meta.resolve("@diorama-server/workers/wrangler-configs"),
);
const wrangler = path.join(wranglerPackage.resolve("wrangler/package.json"), "../bin/wrangler.js");

const runWrangler = async (args: string[]) => {
  const { promise, resolve, reject } = Promise.withResolvers<undefined>();
  const child = spawn(process.execPath, [wrangler, ...args, "--persist-to", state], {
    cwd: directory,
    stdio: "inherit",
    env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
  });
  let isStopping = false;
  const stop = (signal: NodeJS.Signals) => {
    isStopping = true;
    child.kill(signal);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  child.once("error", reject);
  child.once("exit", (code) => {
    if (code === 0 || isStopping) resolve(undefined);
    else reject(new Error(`wrangler ${args.join(" ")} ended with ${code}`));
  });
  return promise;
};

await runWrangler(["d1", "migrations", "apply", "DB", "--local", "--config", "storage.json"]);
await runWrangler([
  "dev",
  "--local",
  // Wrangler's local explorer runs any SQL, without a password. In CI's Linux, Caddy's container can't reach loopback.
  `--ip=${process.env["CI"] === undefined ? "127.0.0.1" : "0.0.0.0"}`,
  `--port=${environment.E2E_WORKERS_PORT}`,
  ...["front", "app", "content", "storage"].flatMap((name) => ["--config", `${name}.json`]),
]);
