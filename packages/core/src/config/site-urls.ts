import { getDomain } from "tldts";
import { z } from "zod";

import { httpsDomainUrlSchema, httpUrlSchema } from "../urls.ts";

import { commaListSchema } from "./comma-list.ts";

const isOrigin = (url: URL) => url.pathname === "/" && url.search === "" && url.hash === "";

export const originSchema = (name: string, url: z.ZodURL) =>
  url
    .transform((value) => new URL(value))
    .refine(isOrigin, `${name} must be an origin, without a path, query or fragment`);

export const originStringSchema = (name: string, url: z.ZodURL) =>
  originSchema(name, url).transform((parsed) => parsed.origin);

export const originListSchema = (name: string, url: z.ZodURL, defaults: string[] = []) =>
  z
    .union([z.literal("").transform(() => []), commaListSchema(originStringSchema(name, url))])
    .optional()
    .transform((origins) => origins ?? defaults);

const appUrlSchema = (https: boolean) => originSchema("APP_URL", httpUrlSchema({ https }));

const contentUrlSchema = originSchema(
  "CONTENT_URL",
  httpsDomainUrlSchema("CONTENT_URL must be an https URL on a domain"),
);

const embedUrlSchema = originSchema(
  "EMBED_URL",
  httpsDomainUrlSchema("EMBED_URL must be an https URL on a domain"),
).optional();

/** `embed` isn't a diorama id, so no diorama's host can be the default. */
export const embedUrlFor = (contentUrl: URL, embedUrl: URL | undefined) =>
  embedUrl ?? new URL(`${contentUrl.protocol}//embed.${contentUrl.host}`);

const isWithin = (host: string, parent: string) => host === parent || host.endsWith(`.${parent}`);

/**
 * Content hosts must be a different site from the app. With a shared registrable domain, diorama
 * pages are same-site with the app. `SameSite` cookies then no longer keep them apart.
 */
export const sharesSiteWithApp = (appUrl: URL, contentUrl: URL) => {
  const appHost = appUrl.hostname;
  const contentHost = contentUrl.hostname;
  if (isWithin(appHost, contentHost) || isWithin(contentHost, appHost)) return true;
  const appDomain = getDomain(appHost, { allowPrivateDomains: true });
  const contentDomain = getDomain(contentHost, { allowPrivateDomains: true });
  return appDomain !== null && appDomain === contentDomain;
};

export const siteUrlsSchema = z.union([
  z
    .object({
      NODE_ENV: z
        .literal("production")
        .describe("Enables production checks. Outside the image, the default is `development`."),
      APP_URL: appUrlSchema(true).describe("Public HTTPS origin of the app and MCP endpoint."),
      CONTENT_URL: contentUrlSchema.describe("HTTPS origin under which pages get their own hosts."),
      EMBED_URL: embedUrlSchema.describe(
        "MCP Apps assets. Defaults to `https://embed.{content domain}`.",
      ),
    })
    .refine((env) => !sharesSiteWithApp(env.APP_URL, env.CONTENT_URL), {
      error: "CONTENT_URL must be on a different registrable domain from APP_URL",
      path: ["CONTENT_URL"],
    })
    .refine(
      (env) => env.EMBED_URL === undefined || !sharesSiteWithApp(env.APP_URL, env.EMBED_URL),
      {
        error: "EMBED_URL must be on a different registrable domain from APP_URL",
        path: ["EMBED_URL"],
      },
    ),
  z.object({
    NODE_ENV: z.enum(["development", "test"]).default("development"),
    APP_URL: appUrlSchema(false).default(new URL("https://localhost:4000")),
    CONTENT_URL: contentUrlSchema.default(new URL("https://content.localhost:4002")),
    EMBED_URL: embedUrlSchema,
  }),
]);
