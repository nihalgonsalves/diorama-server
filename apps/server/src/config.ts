import { pageSourcesEnvSchema } from "@diorama-server/core/config/page-sources";
import { embedUrlFor, siteUrlsSchema } from "@diorama-server/core/config/site-urls";
import { secretListSchema } from "@diorama-server/core/crypto/keys";
import { httpUrlSchema } from "@diorama-server/core/urls";
import { s3EnvSchema } from "@diorama-server/storage-s3/config";
import { databaseLocationSchema } from "@diorama-server/storage/database-location";
import { telemetryEnvSchema, telemetrySettingsFrom } from "@diorama-server/telemetry/settings";
import { z } from "zod";

import { smtpEnvSchema } from "./email/smtp-config.ts";
import { hostedModeEnvSchema } from "./modes/hosted/config.ts";
import { singleModeEnvSchema } from "./modes/single/config.ts";
import { isProjectSite } from "./shared/project-site.ts";
import { repositoryUrl } from "./shared/repository.ts";

const daysSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(3650)
  .transform((days) => Temporal.Duration.from({ hours: days * 24 }));

export const sharedEnvSchema = z.object({
  APP_NAME: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .default("Diorama")
    .describe("Name shown in the app, chats, and MCP clients."),
  SERVER_SECRET: secretListSchema("SERVER_SECRET").describe("App secrets, newest first."),
  /** Exactly the reverse proxies in front of the server: too many lets clients choose their rate-limit address. */
  TRUSTED_PROXY_HOPS: z.coerce
    .number({
      error: "TRUSTED_PROXY_HOPS must be the number of reverse proxies in front of the server",
    })
    .int()
    .min(1)
    .describe("Exact number of reverse proxies in front of the app, at least one."),
  OAUTH_RATE_LIMIT_PER_MINUTE: z.coerce
    .number()
    .int()
    .min(0)
    .default(300)
    .describe("OAuth requests per client address per app instance. Zero disables the limit."),
  MCP_GRANT_MAX_DAYS: daysSchema
    .optional()
    .describe("Maximum days before an MCP client must sign in again (1–3650)."),
  DELETED_RETENTION_DAYS: daysSchema
    .prefault(30)
    .describe("Days before permanent deletion of a page, versions, comments, and data (1–3650)."),
  ...pageSourcesEnvSchema.shape,
  ...telemetryEnvSchema.shape,
  SOURCE_URL: httpUrlSchema()
    .default(repositoryUrl)
    .describe("Source code link in the app. If you run a modified version, link to its source."),
  PRIVACY_URL: httpUrlSchema()
    .optional()
    .describe(
      "Link to your privacy policy, shown in the app, in invitation emails, and before connecting an agent.",
    ),
  TERMS_URL: httpUrlSchema()
    .optional()
    .describe("Link to your terms of service, shown in the app."),
  LEGAL_NOTICE_URL: httpUrlSchema()
    .optional()
    .describe("Link to your legal notice (Impressum), shown in the app."),
  OPENAI_APPS_CHALLENGE: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Public token that OpenAI reads from `/.well-known/openai-apps-challenge` to verify your domain.",
    ),
  SELF_HOSTING_DOCS_ENABLED: z
    .stringbool()
    .default(false)
    .describe(
      "Serve the self-hosting guides in `/docs` and list them in `llms.txt`. In `hosted` mode, also list them in the sitemap and link to them from the home page. If `false`, links to them go to [diorama.town](https://diorama.town).",
    ),
  FEEDBACK_ENABLED: z
    .stringbool()
    .default(false)
    .describe(
      "Let connected apps report problems with the server and ideas for it, and let people report a diorama that a chat can't show. People can turn this off for each app with its **Send feedback** permission. Apps connected while this is `false` have the permission. In `single` mode, admins read the reports in the app. In `hosted` mode, [query the database](./operations.mdx#feedback).",
    ),
  /** Fetches of client-chosen URLs go through it, so it must refuse private addresses. `none` only without a private network (Workers). */
  EGRESS_PROXY: z
    .union([z.literal("none"), httpUrlSchema()], {
      error: "EGRESS_PROXY must be the URL of an egress proxy such as Smokescreen, or none",
    })
    .describe(
      "Proxy for URLs supplied by clients. See [network requirements](./network.mdx#requests).",
    ),
});

export const modeEnvSchema = z.discriminatedUnion("ORG_MODE", [
  singleModeEnvSchema,
  hostedModeEnvSchema,
]);

const envSchema = sharedEnvSchema.and(siteUrlsSchema).and(modeEnvSchema);

export const parseConfig = (env: Record<string, unknown>) => {
  const parsed = envSchema.parse(env);
  const publicUrl = parsed.APP_URL;

  return {
    appName: parsed.APP_NAME,
    sourceUrl: parsed.SOURCE_URL,
    privacyUrl: parsed.PRIVACY_URL,
    termsUrl: parsed.TERMS_URL,
    legalNoticeUrl: parsed.LEGAL_NOTICE_URL,
    openAiAppsChallenge: parsed.OPENAI_APPS_CHALLENGE,
    // Other servers redirect to the project's site, so it must never redirect to itself.
    selfHostingDocsEnabled: parsed.SELF_HOSTING_DOCS_ENABLED || isProjectSite(publicUrl),
    feedbackEnabled: parsed.FEEDBACK_ENABLED,
    nodeEnv: parsed.NODE_ENV,
    publicUrl,
    issuer: publicUrl.origin,
    mcpUrl: new URL("/mcp", publicUrl),
    pageSources: parsed.PAGE_SOURCES,
    contentUrl: parsed.CONTENT_URL,
    embedUrl: embedUrlFor(parsed.CONTENT_URL, parsed.EMBED_URL),
    mode: parsed.mode,
    emailFrom:
      parsed.mode.kind === "hosted"
        ? { name: parsed.APP_NAME, address: parsed.mode.emailAddress }
        : undefined,
    telemetry: telemetrySettingsFrom(parsed),
    serverSecrets: parsed.SERVER_SECRET,
    trustedProxyHops: parsed.TRUSTED_PROXY_HOPS,
    oauthRateLimitPerMinute: parsed.OAUTH_RATE_LIMIT_PER_MINUTE,
    mcpGrantMaxAge: parsed.MCP_GRANT_MAX_DAYS,
    deletedRetention: parsed.DELETED_RETENTION_DAYS,
    viewFontOrigins: parsed.VIEW_FONT_ORIGINS,
    egressProxy: parsed.EGRESS_PROXY === "none" ? undefined : new URL(parsed.EGRESS_PROXY),
  };
};

/** Without `mode`, so that shared code can't depend on one mode's settings. */
export type Config = Omit<ReturnType<typeof parseConfig>, "mode">;

export type ModeConfig = ReturnType<typeof parseConfig>["mode"];

export const nodeEnvSchema = z
  .object({
    PORT: z.coerce
      .number()
      .int()
      .min(1)
      .max(65_535)
      .default(4000)
      .describe("HTTP port behind the reverse proxy."),
    DATABASE_URL: databaseLocationSchema,
  })
  .transform(({ PORT, DATABASE_URL }) => ({ port: PORT, database: DATABASE_URL }));

export const loadConfig = () => {
  const config = parseConfig(process.env);
  return {
    ...config,
    ...nodeEnvSchema.parse(process.env),
    s3: s3EnvSchema.parse(process.env),
    email: config.emailFrom && {
      smtp: smtpEnvSchema.parse(process.env),
      from: config.emailFrom,
    },
  };
};
