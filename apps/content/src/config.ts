import { pageSourcesEnvSchema } from "@diorama-server/core/config/page-sources";
import { embedUrlFor, siteUrlsSchema } from "@diorama-server/core/config/site-urls";
import { secretListSchema } from "@diorama-server/core/crypto/keys";
import { s3EnvSchema } from "@diorama-server/storage-s3/config";
import { databaseLocationSchema } from "@diorama-server/storage/database-location";
import { telemetryEnvSchema, telemetrySettingsFrom } from "@diorama-server/telemetry/settings";
import { z } from "zod";

export const contentEnvSchema = z.object({
  CONTENT_SECRET: secretListSchema("CONTENT_SECRET").describe(
    "Content cookie secrets, newest first.",
  ),
  ...pageSourcesEnvSchema.shape,
  ...telemetryEnvSchema.shape,
});

const envSchema = z.intersection(contentEnvSchema, siteUrlsSchema);

export const parseConfig = (env: Record<string, unknown>) => {
  const parsed = envSchema.parse(env);
  return {
    nodeEnv: parsed.NODE_ENV,
    appOrigin: parsed.APP_URL.origin,
    pageSources: parsed.PAGE_SOURCES,
    viewFontOrigins: parsed.VIEW_FONT_ORIGINS,
    contentUrl: parsed.CONTENT_URL,
    embedUrl: embedUrlFor(parsed.CONTENT_URL, parsed.EMBED_URL),
    contentSecrets: parsed.CONTENT_SECRET,
    telemetry: telemetrySettingsFrom(parsed),
  };
};

export type Config = ReturnType<typeof parseConfig>;

export const nodeEnvSchema = z
  .object({
    PORT: z.coerce
      .number()
      .int()
      .min(1)
      .max(65_535)
      .default(4003)
      .describe("HTTP port behind the reverse proxy."),
    DATABASE_URL: databaseLocationSchema,
  })
  .transform(({ PORT, DATABASE_URL }) => ({ port: PORT, database: DATABASE_URL }));

export const loadConfig = () => ({
  ...parseConfig(process.env),
  ...nodeEnvSchema.parse(process.env),
  s3: s3EnvSchema.parse(process.env),
});
