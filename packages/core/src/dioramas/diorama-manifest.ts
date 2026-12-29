import { z } from "zod";

import { dataRulesSchema } from "../data/data-rules.ts";
import { jsonCodec } from "../json-codec.ts";

export const manifestPath = "diorama.json";

const manifestSchema = z.strictObject({
  version: z.literal(1),
  data: z.strictObject({ rules: dataRulesSchema }).optional(),
});

type Manifest = z.infer<typeof manifestSchema>;

export const parseManifest = (
  text: string,
): { outcome: "parsed"; manifest: Manifest } | { outcome: "invalid"; message: string } => {
  const parsed = jsonCodec(manifestSchema).safeParse(text);
  return parsed.success
    ? { outcome: "parsed", manifest: parsed.data }
    : { outcome: "invalid", message: `${manifestPath}: ${z.prettifyError(parsed.error)}` };
};
