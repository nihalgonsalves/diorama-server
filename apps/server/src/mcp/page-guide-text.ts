import type { PageSources } from "@diorama-server/core/config/page-sources";
import { contentRequestLimit } from "@diorama-server/core/content/request-limit";
import { dataQuotas } from "@diorama-server/core/data/data-quotas";
import { maxDocumentBytes } from "@diorama-server/core/data/data-writes";
import { appIconLimits } from "@diorama-server/core/dioramas/app-icon";
import { thumbnailLimits } from "@diorama-server/core/dioramas/page-metadata";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import { dataLimits } from "@diorama-server/protocol/data";
import { downloadLimits } from "@diorama-server/protocol/runtime";

import { viewTeardownTimeout } from "../shared/diorama-tools.ts";

const mib = (bytes: number) => bytes / 1024 / 1024;

export const andFrom = (base: string, origins: readonly string[]) =>
  origins.length === 0
    ? base
    : `${base}, and from ${origins.map((origin) => new URL(origin).host).join(", ")}`;

const hostTips = (sources: PageSources) =>
  [
    { host: "https://cdn.plot.ly", tip: "Add `crossorigin` to tags for cdn.plot.ly." },
    {
      host: "https://cdn.jsdelivr.net",
      tip: "For Tailwind, use https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4. cdn.tailwindcss.com doesn't load.",
    },
  ]
    .filter(({ host }) => sources.script.includes(host))
    .map(({ tip }) => ` ${tip}`)
    .join("");

const limits = {
  thumbnailFormats: thumbnailLimits.formats,
  thumbnailMib: mib(thumbnailLimits.maxBytes),
  iconFormats: appIconLimits.formats,
  iconKib: appIconLimits.maxBytes / 1024,
  downloadMib: mib(downloadLimits.maxBytes),
  teardownSeconds: viewTeardownTimeout.total("seconds"),
  batchWrites: dataLimits.maxWritesPerBatch,
  documentKib: maxDocumentBytes / 1024,
  dataDocuments: dataQuotas.maxDocuments,
  dataMib: mib(dataQuotas.maxBytes),
  personDocuments: dataQuotas.perPerson.maxDocuments,
  personMib: mib(dataQuotas.perPerson.maxBytes),
  personalOrgMib: mib(personalOrgLimits.maxDataBytes),
  writesPerMinute: dataQuotas.writes.count,
  personWritesPerMinute: dataQuotas.writes.perAuthor,
  requests: contentRequestLimit.requests,
  requestSeconds: contentRequestLimit.periodSeconds,
  queryDocuments: dataLimits.maxQueryLimit,
  filters: dataLimits.maxFilters,
  filterCharacters: dataLimits.maxFilterTextLength,
};

const placeholder = /\{\{(\w+)\}\}/g;

const fillIn = (template: string, values: Record<string, string | number>) => {
  const unused = new Set(Object.keys(values));
  const text = template.replaceAll(placeholder, (_match, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`No value for {{${name}}}`);
    unused.delete(name);
    return String(value);
  });
  if (unused.size > 0) throw new Error(`No placeholder for ${[...unused].join(", ")}`);
  return text;
};

/** The docs generator runs without Vite, so each caller loads `page-guide.md` itself. */
export const pageGuideText = ({
  template,
  runtimeTypes,
  sources,
}: {
  template: string;
  runtimeTypes: string;
  sources: PageSources;
}) =>
  fillIn(template, {
    ...limits,
    scriptHosts: andFrom("", sources.script),
    styleHosts: andFrom("", sources.style),
    fontHosts: andFrom("", sources.font),
    mediaHosts: andFrom("", sources.media),
    connectHosts: andFrom("", sources.connect),
    hostTips: hostTips(sources),
    runtimeTypes,
  });
