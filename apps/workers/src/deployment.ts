import { readFile } from "node:fs/promises";

import { jsonCodec } from "@diorama-server/core/json-codec";
import { z } from "zod";

/** `EMBED_URL` would need a route of its own. */
const fixedSettings = new Set([
  "NODE_ENV",
  "APP_URL",
  "CONTENT_URL",
  "EMBED_URL",
  "EGRESS_PROXY",
  "TRUSTED_PROXY_HOPS",
  "PAGE_SOURCES",
  "DIORAMA_LOCATION",
  "COMMIT_SHA",
]);
const secretName = /SECRET|PROVIDER_CONFIG/;

const locationSchema = z.enum([
  "wnam",
  "enam",
  "sam",
  "weur",
  "eeur",
  "apac",
  "apac-ne",
  "apac-se",
  "oc",
  "afr",
  "me",
]);

const settingsSchema = z.record(
  z
    .string()
    .refine((name) => !fixedSettings.has(name), "A deployment can't set this")
    .refine((name) => !secretName.test(name), "Secrets don't belong in a deployment's file"),
  z.string(),
);

/** Rate limits with the same number share their counts in the whole Cloudflare account. */
const rateLimitNamespaceSchema = z.string().regex(/^[1-9][0-9]*$/);

export const deploymentSchema = z.strictObject({
  namePrefix: z.string().regex(/^[a-z][a-z0-9-]*$/),
  appUrl: z.url(),
  contentUrl: z.url(),
  contentZone: z.string(),
  databaseId: z.uuid(),
  objectLocation: locationSchema.optional(),
  files: z.strictObject({ bucket: z.string(), jurisdiction: z.string().optional() }),
  pageSources: z.string(),
  oauthRequestsPerMinute: z.int().min(1),
  oauthRateLimitNamespace: rateLimitNamespaceSchema,
  contentRateLimitNamespace: rateLimitNamespaceSchema,
  appSettings: settingsSchema,
});

export type Deployment = z.infer<typeof deploymentSchema>;
export const providerSecretName = ({ appSettings }: Deployment) => {
  const mode = z.enum(["single", "hosted"]).default("single").parse(appSettings["ORG_MODE"]);
  return mode === "hosted" ? "HOSTED_PROVIDER_CONFIG" : "OIDC_CLIENT_SECRET";
};

export const readDeployment = async (file: string) =>
  jsonCodec(deploymentSchema).parse(await readFile(file, "utf8"));
