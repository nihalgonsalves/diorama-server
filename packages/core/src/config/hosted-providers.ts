import { z } from "zod";

import { jsonCodec } from "../json-codec.ts";
import { httpUrlSchema } from "../urls.ts";

const clientShape = {
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  replacementUrl: httpUrlSchema().optional(),
};

const staticLoginSchema = z.strictObject({
  username: z.string().min(1).max(64),
  password: z.string().min(32).max(256),
  email: z.email(),
});

export type StaticLogin = z.output<typeof staticLoginSchema>;

const providerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("google"), ...clientShape }),
  z.strictObject({ type: z.literal("github"), ...clientShape }),
  z.strictObject({
    type: z.literal("static"),
    logins: z
      .array(staticLoginSchema)
      .min(1)
      .refine((logins) => new Set(logins.map(({ username }) => username)).size === logins.length, {
        error: "List each username at most once",
      }),
  }),
]);

export const hasReplacementUrl = (provider: z.output<typeof providerSchema>) =>
  provider.type !== "static" && provider.replacementUrl !== undefined;

export const hostedProviders = jsonCodec(
  z
    .array(providerSchema)
    .refine((providers) => providers.some(({ type }) => type !== "static"), {
      error: "List Google, GitHub, or both",
    })
    .refine((providers) => new Set(providers.map(({ type }) => type)).size === providers.length, {
      error: "List each provider type at most once",
    }),
  // A JSON parse error can quote the client secrets.
  { parserMessage: "hidden" },
);
