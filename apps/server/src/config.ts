import { pageSourcesEnvSchema } from "@diorama-server/core/config/page-sources";
import {
  embedUrlFor,
  originListSchema,
  siteUrlsSchema,
} from "@diorama-server/core/config/site-urls";
import { secretListSchema } from "@diorama-server/core/crypto/keys";
import { httpsDomainUrlSchema, httpUrlSchema } from "@diorama-server/core/urls";
import { s3EnvSchema } from "@diorama-server/storage-s3/config";
import { databaseLocationSchema } from "@diorama-server/storage/database-location";
import { telemetryEnvSchema, telemetrySettingsFrom } from "@diorama-server/telemetry/settings";
import { z } from "zod";

import { smtpEnvSchema } from "./email/smtp-config.ts";
import { hostedModeEnvSchema } from "./modes/hosted/config.ts";
import { singleModeEnvSchema } from "./modes/single/config.ts";
import { repositoryUrl } from "./shared/repository.ts";

const daysSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(3650)
  .transform((days) => Temporal.Duration.from({ hours: days * 24 }));

const sharedEnvSchema = z.object({
  APP_NAME: z.string().trim().min(1).max(64).default("Diorama"),
  SERVER_SECRET: secretListSchema("SERVER_SECRET"),
  /** Exactly the reverse proxies in front of the server: too many lets clients choose their rate-limit address. */
  TRUSTED_PROXY_HOPS: z.coerce
    .number({
      error: "TRUSTED_PROXY_HOPS must be the number of reverse proxies in front of the server",
    })
    .int()
    .min(1),
  OAUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).default(300),
  MCP_GRANT_MAX_DAYS: daysSchema.optional(),
  DELETED_RETENTION_DAYS: daysSchema.prefault(30),
  ...pageSourcesEnvSchema.shape,
  ...telemetryEnvSchema.shape,
  SOURCE_URL: httpUrlSchema()
    .default(repositoryUrl)
    .describe("Source code link in the app. If you run a modified version, link to its source."),
  PRIVACY_URL: httpUrlSchema()
    .optional()
    .describe(
      "Link to your privacy policy, shown in the app, in invitation emails and before connecting an agent.",
    ),
  TERMS_URL: httpUrlSchema()
    .optional()
    .describe("Link to your terms of service, shown in the app."),
  LEGAL_NOTICE_URL: httpUrlSchema()
    .optional()
    .describe("Link to your legal notice (Impressum), shown in the app."),
  /**
   * Origins hosts load their fonts from (`styles.css.fonts`). Allowed in the view's CSP, which hosts
   * also apply to scripts and styles, so it must name only hosts' own asset origins.
   */
  VIEW_FONT_ORIGINS: originListSchema(
    "VIEW_FONT_ORIGINS",
    httpsDomainUrlSchema("VIEW_FONT_ORIGINS must be comma-separated https URLs on domains"),
    ["https://assets.claude.ai"],
  ),
  /** Fetches of client-chosen URLs go through it, so it must refuse private addresses. `none` only without a private network (Workers). */
  EGRESS_PROXY: z.union([z.literal("none"), httpUrlSchema()], {
    error: "EGRESS_PROXY must be the URL of an egress proxy such as Smokescreen, or none",
  }),
});

const modeEnvSchema = z.discriminatedUnion("ORG_MODE", [singleModeEnvSchema, hostedModeEnvSchema]);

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

const nodeEnvSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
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
