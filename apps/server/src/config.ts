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

import { singleModeEnvSchema } from "./modes/single/config.ts";

const daysSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(3650)
  .transform((days) => Temporal.Duration.from({ hours: days * 24 }));

const sharedEnvSchema = z.object({
  APP_NAME: z.string().trim().min(1).max(64).default("Diorama"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  OIDC_ISSUER: httpUrlSchema(),
  OIDC_CLIENT_ID: z.string().min(1),
  OIDC_CLIENT_SECRET: z.string().min(1),
  OIDC_ALLOW_INSECURE_HTTP: z.stringbool().default(false),
  DATABASE_URL: databaseLocationSchema,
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
  ...pageSourcesEnvSchema.shape,
  ...telemetryEnvSchema.shape,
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

const envSchema = sharedEnvSchema.and(siteUrlsSchema).and(singleModeEnvSchema);

export const parseConfig = (env: Record<string, string | undefined>) => {
  const parsed = envSchema.parse(env);
  const publicUrl = parsed.APP_URL;

  return {
    appName: parsed.APP_NAME,
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    publicUrl,
    issuer: publicUrl.origin,
    mcpUrl: new URL("/mcp", publicUrl),
    pageSources: parsed.PAGE_SOURCES,
    contentUrl: parsed.CONTENT_URL,
    embedUrl: embedUrlFor(parsed.CONTENT_URL, parsed.EMBED_URL),
    mode: parsed.mode,
    oidc: {
      issuer: new URL(parsed.OIDC_ISSUER),
      clientId: parsed.OIDC_CLIENT_ID,
      clientSecret: parsed.OIDC_CLIENT_SECRET,
      allowInsecureHttp: parsed.OIDC_ALLOW_INSECURE_HTTP,
    },
    database: parsed.DATABASE_URL,
    telemetry: telemetrySettingsFrom(parsed),
    serverSecrets: parsed.SERVER_SECRET,
    trustedProxyHops: parsed.TRUSTED_PROXY_HOPS,
    oauthRateLimitPerMinute: parsed.OAUTH_RATE_LIMIT_PER_MINUTE,
    mcpGrantMaxAge: parsed.MCP_GRANT_MAX_DAYS,
    viewFontOrigins: parsed.VIEW_FONT_ORIGINS,
    egressProxy: parsed.EGRESS_PROXY === "none" ? undefined : new URL(parsed.EGRESS_PROXY),
  };
};

/** Without `mode`, so that shared code can't depend on one mode's settings. */
export type Config = Omit<ReturnType<typeof parseConfig>, "mode">;

export const loadConfig = () => ({
  ...parseConfig(process.env),
  s3: s3EnvSchema.parse(process.env),
});
