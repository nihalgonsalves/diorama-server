import { z } from "zod";

import { jsonCodec } from "../json-codec.ts";
import { httpUrlSchema } from "../urls.ts";

const providerShape = {
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  replacementUrl: httpUrlSchema().optional(),
};

const providerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("google"), ...providerShape }),
  z.strictObject({ type: z.literal("github"), ...providerShape }),
]);

export const hostedProviders = jsonCodec(
  z
    .array(providerSchema)
    .min(1)
    .refine((providers) => new Set(providers.map(({ type }) => type)).size === providers.length, {
      error: "List each provider type at most once",
    }),
  // A JSON parse error can quote the client secrets.
  { parserMessage: "hidden" },
);
