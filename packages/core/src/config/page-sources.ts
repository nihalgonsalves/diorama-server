import { z } from "zod";

import { jsonCodec } from "../json-codec.ts";
import { httpsDomainUrlSchema } from "../urls.ts";

import { originListSchema, originStringSchema } from "./site-urls.ts";

const sourceList = (defaults: string[]) =>
  z
    .array(
      originStringSchema(
        "PAGE_SOURCES",
        httpsDomainUrlSchema("PAGE_SOURCES entries must be https URLs on domains"),
      ),
    )
    .default(defaults);

const scriptHosts = [
  "https://cdnjs.cloudflare.com",
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://code.jquery.com",
  "https://cdn.plot.ly",
];

const pageSourcesSchema = z.strictObject({
  script: sourceList(scriptHosts),
  style: sourceList([
    "https://fonts.googleapis.com",
    "https://cdnjs.cloudflare.com",
    "https://cdn.jsdelivr.net",
    "https://unpkg.com",
  ]),
  font: sourceList([
    "https://fonts.gstatic.com",
    "https://cdnjs.cloudflare.com",
    "https://cdn.jsdelivr.net",
    "https://unpkg.com",
  ]),
  media: sourceList([]),
  // `connect` allows the `script` hosts, because libraries such as Pyodide fetch their own files
  // from the CDN that served them.
  connect: sourceList(scriptHosts),
});

export type PageSources = z.output<typeof pageSourcesSchema>;

export const pageSourcesEnvSchema = z.object({
  PAGE_SOURCES: jsonCodec(pageSourcesSchema)
    .prefault("{}")
    .describe("JSON overrides for [external origins](deployment.md#page-isolation)."),
  VIEW_FONT_ORIGINS: originListSchema(
    "VIEW_FONT_ORIGINS",
    httpsDomainUrlSchema("VIEW_FONT_ORIGINS must be comma-separated https URLs on domains"),
    ["https://assets.claude.ai"],
  ).describe("Comma-separated HTTPS origins for [chat fonts](deployment.md#page-isolation)."),
});
