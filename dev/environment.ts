import * as content from "../apps/content/src/config.ts";
import * as app from "../apps/server/src/config.ts";
import { smtpEnvSchema } from "../apps/server/src/email/smtp-config.ts";
import { siteUrlsSchema } from "../packages/core/src/config/site-urls.ts";
import { s3EnvSchema } from "../packages/storage-s3/src/config.ts";

import { writeDocsPage } from "./write-docs-page.ts";

const common = { ...siteUrlsSchema.options[0].shape, ...s3EnvSchema.in.shape };
const servers = {
  App: { ...common, ...app.sharedEnvSchema.shape, ...app.nodeEnvSchema.in.shape },
  Content: { ...common, ...content.contentEnvSchema.shape, ...content.nodeEnvSchema.in.shape },
};
const [singleModeEnvSchema, hostedModeEnvSchema] = app.modeEnvSchema.options;
const single = singleModeEnvSchema.in.shape;
const hosted = { ...hostedModeEnvSchema.in.shape, ...smtpEnvSchema.in.shape };

type Field = {
  description?: string | undefined;
  safeParse: (input: undefined) => { success: boolean; data?: unknown };
};
const fallback = (name: string, field: Field) => {
  if (name === "NODE_ENV") return "Image sets `production`";
  if (name === "PAGE_SOURCES") return "Defaults[^1]";
  const result = field.safeParse(undefined);
  if (!result.success) return "Required";
  if (result.data === undefined) return "Optional";
  if (result.data instanceof Temporal.Duration) return String(result.data.hours / 24);
  const value = Array.isArray(result.data) ? result.data.join(", ") : result.data;
  if (typeof value !== "string" && typeof value !== "boolean" && typeof value !== "number")
    throw new Error("Unsupported default for " + name);
  return "`" + String(value) + "`";
};

type Fields = Partial<Record<string, Field>>;
const appFields: Fields = servers.App;
const contentFields: Fields = servers.Content;
const singleFields: Fields = single;
const hostedFields: Fields = hosted;
type Scope = "Both" | "Content" | "App" | "Single" | "Hosted";
const setting = (name: string): [Scope, string] => {
  const appField = appFields[name];
  const contentField = contentFields[name];
  if (appField && contentField) {
    const first = fallback(name, appField);
    const second = fallback(name, contentField);
    return ["Both", first === second ? first : `App ${first}, content ${second}`];
  }
  if (appField) return ["App", fallback(name, appField)];
  if (contentField) return ["Content", fallback(name, contentField)];
  if (name === "ORG_MODE") return ["App", "`single`"];
  const team = singleFields[name];
  if (team) return ["Single", fallback(name, team)];
  const personal = hostedFields[name];
  if (personal) return ["Hosted", fallback(name, personal)];
  throw new Error("Unknown setting " + name);
};

const rows: { scope: Scope; required: boolean; line: string }[] = [];
const settings = { ...servers.App, ...servers.Content, ...single, ...hosted };

for (const name of Object.keys(settings).toSorted()) {
  const descriptions = new Set(
    [appFields, contentFields, singleFields, hostedFields]
      .map((fields) => fields[name]?.description)
      .filter((description) => description !== undefined),
  );
  if (descriptions.size > 1) throw new Error("Conflicting descriptions for " + name);
  const [description] = descriptions;
  if (!description) throw new Error("Missing description for " + name);
  const [scope, value] = setting(name);
  rows.push({
    scope,
    required: value === "Required",
    line: `| \`${name}\` | ${value} | ${description} |`,
  });
}

const table = (scope: Scope) => [
  "| Variable | If unset | Purpose |",
  "| --- | --- | --- |",
  ...rows
    .filter((row) => row.scope === scope)
    .toSorted((a, b) => Number(b.required) - Number(a.required))
    .map((row) => row.line),
];
const lines = [
  "These settings apply to the Node servers. See [Domains and network](./network.mdx), [Sign-in](../../how-to/self-hosting/sign-in.mdx), and [Storage](../../how-to/self-hosting/storage.mdx) for requirements that span several settings.",
  "",
  "## Common",
  "",
  "### Both",
  "",
  ...table("Both"),
  "",
  "### Content",
  "",
  ...table("Content"),
  "",
  "### App",
  "",
  ...table("App"),
  "",
  "## Single-organisation mode",
  "",
  "These settings apply to the app server when `ORG_MODE=single` (the default). Exactly one [admission rule](../../how-to/self-hosting/sign-in.mdx#single-organisation) is required.",
  "",
  ...table("Single"),
  "",
  "## Hosted mode",
  "",
  "These settings apply to the app server when `ORG_MODE=hosted`. Each person gets a [personal organisation](../../how-to/self-hosting/sign-in.mdx#hosted-organisations).",
  "",
  ...table("Hosted"),
  "",
  "[^1]: See the [default origins for each resource type](https://github.com/nihalgonsalves/diorama-server/blob/main/packages/core/src/config/page-sources.ts).",
];
await writeDocsPage("reference/self-hosting/environment.mdx", {
  title: "Environment variables",
  description: "Every setting of the Node servers, and its default.",
  generator: "environment.ts",
  body: lines.join("\n"),
});
