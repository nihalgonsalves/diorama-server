import { contentRequestLimit } from "../packages/core/src/content/request-limit.ts";
import { dataQuotas } from "../packages/core/src/data/data-quotas.ts";
import { maxDocumentBytes } from "../packages/core/src/data/data-writes.ts";
import { appIconLimits } from "../packages/core/src/dioramas/app-icon.ts";
import { dioramaLimits } from "../packages/core/src/dioramas/diorama-limits.ts";
import { thumbnailLimits } from "../packages/core/src/dioramas/page-metadata.ts";
import { draftLifetime } from "../packages/core/src/dioramas/service/drafting.ts";
import { personalOrgLimits } from "../packages/core/src/orgs/personal-org-limits.ts";
import { invitationLimits } from "../packages/core/src/sharing/invitation-limits.ts";
import { commentLimits } from "../packages/protocol/src/comment-limits.ts";
import { dataLimits } from "../packages/protocol/src/data.ts";
import { downloadLimits } from "../packages/protocol/src/runtime.ts";

import { writeDocsPage } from "./write-docs-page.ts";

const count = (value: number) => value.toLocaleString("en-GB");

const size = (bytes: number) => {
  const kibibytes = bytes / 1024;
  if (kibibytes < 1024) return `${count(kibibytes)} KiB`;
  const mebibytes = kibibytes / 1024;
  return mebibytes < 1024 ? `${count(mebibytes)} MiB` : `${count(mebibytes / 1024)} GiB`;
};

const days = (duration: Temporal.Duration) => `${count(duration.total("hours") / 24)} days`;

const every = (duration: Temporal.Duration) => `${count(duration.total("hours"))} hours`;

const table = (rows: [limit: string, value: string][]) =>
  ["| Limit | Value |", "| --- | --- |", ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");

const { perPerson, writes } = dataQuotas;
const { publishes } = personalOrgLimits;
const { emailsFromOnePerson, emailsToOneAddress } = invitationLimits;

await writeDocsPage("reference/limits.mdx", {
  title: "Limits",
  description: "How much a diorama, its data, and an organisation can hold.",
  generator: "limits.ts",
  body: `These limits are fixed.

## Files

${table([
  ["Files in a version", count(dioramaLimits.maxFiles)],
  ["Size of a file", size(dioramaLimits.maxFileBytes)],
  ["Size of a version", size(dioramaLimits.maxVersionBytes)],

  [
    "Time a draft is kept after its last change, while its app stays connected",
    days(draftLifetime),
  ],
  ["Size of a thumbnail", size(thumbnailLimits.maxBytes)],
  ["Size of an app icon", size(appIconLimits.maxBytes)],
  ["Size of a file that a page saves for you", size(downloadLimits.maxBytes)],
])}

## Page data

${table([
  ["Documents in a diorama", count(dataQuotas.maxDocuments)],
  ["Data in a diorama", size(dataQuotas.maxBytes)],
  [
    "Last written by one person other than the owner",
    `${count(perPerson.maxDocuments)} documents or ${size(perPerson.maxBytes)}`,
  ],
  ["Size of a document", size(maxDocumentBytes)],
  [
    "Writes to a diorama",
    `${count(writes.count)} a minute, ${count(writes.perAuthor)} by one person`,
  ],
  ["Writes in a batch", count(dataLimits.maxWritesPerBatch)],
  ["Documents in a query's result", count(dataLimits.maxQueryLimit)],
  [
    "Requests by one person to a diorama, for files and data",
    `${count(contentRequestLimit.requests)} in ${count(contentRequestLimit.periodSeconds)} seconds`,
  ],
])}

When data is full, people can still delete documents and make them smaller.

## Comments

${table([["Length of a comment", `${count(commentLimits.maxBodyLength)} characters`]])}

<show when={props.orgKind === "personal"}>

## Personal organisations

${table([
  ["Files in all dioramas", size(personalOrgLimits.maxFileBytes)],
  ["Data in all dioramas", size(personalOrgLimits.maxDataBytes)],
  ["Publishing", `${count(publishes.count)} times in ${every(publishes.per)}`],
  ["Guests and pending invitations for a diorama", count(invitationLimits.guestsAndInvitations)],
  ["Time to accept an invitation", days(invitationLimits.lifetime)],
  [
    "Invitations you can send",
    `${count(emailsFromOnePerson.count)} in ${every(emailsFromOnePerson.per)}`,
  ],
  [
    "Invitations one address can get",
    `${count(emailsToOneAddress.count)} in ${every(emailsToOneAddress.per)}`,
  ],
])}

- A file counts as at least ${size(personalOrgLimits.minCountedFileBytes)}.
- New drafts and failed attempts count as publishing.
- Deleted dioramas count until they're deleted permanently.

</show>`,
});
