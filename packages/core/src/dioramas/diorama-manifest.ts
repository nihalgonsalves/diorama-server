import { z } from "zod";

import { utf8 } from "../crypto/encoding.ts";
import { dataRulesSchema } from "../data/data-rules.ts";
import { jsonCodec } from "../json-codec.ts";

import { dioramaPathSchema } from "./diorama-paths.ts";

export const manifestPath = "diorama.json";
export const maxManifestBytes = 64 * 1024;

const appSettingsSchema = z.strictObject({
  short_name: z.string().trim().min(1).max(30).optional(),
  display: z.enum(["standalone", "minimal-ui"]).optional(),
  theme_color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i, "Use a colour such as #1a2b3c")
    .optional(),
  icon: dioramaPathSchema.optional(),
});

export type AppSettings = z.infer<typeof appSettingsSchema>;

const manifestSchema = z.strictObject({
  version: z.literal(1),
  app: appSettingsSchema.optional(),
  data: z.strictObject({ rules: dataRulesSchema }).optional(),
});

type Manifest = z.infer<typeof manifestSchema>;

export const parseManifest = (
  text: string,
): { outcome: "parsed"; manifest: Manifest } | { outcome: "invalid"; message: string } => {
  if (utf8.encode(text).byteLength > maxManifestBytes) {
    return {
      outcome: "invalid",
      message: `${manifestPath}: the file is larger than ${maxManifestBytes / 1024} KiB`,
    };
  }
  const parsed = jsonCodec(manifestSchema).safeParse(text);
  return parsed.success
    ? { outcome: "parsed", manifest: parsed.data }
    : { outcome: "invalid", message: `${manifestPath}: ${z.prettifyError(parsed.error)}` };
};
