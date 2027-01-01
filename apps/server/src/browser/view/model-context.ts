import type { ListScope } from "@diorama-server/core/dioramas/diorama-store";
import type { TypeId } from "@diorama-server/core/type-ids";
import type { z } from "zod";

import type { listDioramasOutputSchema, VersionEntry } from "../../shared/diorama-tools.ts";
import {
  authored,
  type Authorship,
  type ModelText,
  renderForModel,
} from "../../shared/untrusted.ts";
import { type PageState, subpageOf } from "../page-state.ts";
import { isBehindLatest } from "../versions.ts";

import { app, viewTeardown } from "./app.ts";
import { connectorHint } from "./diorama/connector-hint.ts";
import { type FailedNotice, type Notice, noticeLines } from "./diorama/notice.ts";
import type { Reporting } from "./problem-report.tsx";
import type { ShownDiorama } from "./state.ts";

type Section = readonly ModelText[];

// The page's own context and a summary of open comments share the view's one context slot.
let pageContext: Section | undefined;
let commentContext: Section | undefined;
let versionContext: Section | undefined;
let noticeContext: Section | undefined;
let pageErrorContext: Section | undefined;
let shownPageContext: Section | undefined;
let sentContextUnfenced: string | undefined;
let listContext: Section | undefined;
let listShown = false;

export const updateModelContext = async () => {
  if (viewTeardown.signal.aborted || !app.getHostCapabilities()?.updateModelContext?.text) return;
  const pageSections =
    commentContext === undefined
      ? [pageContext]
      : [
          pageContext && ["## Page context\n\n", ...pageContext],
          ["## Comments\n\n", ...commentContext],
        ];
  const dioramaSections = noticeContext
    ? [noticeContext, pageErrorContext]
    : [versionContext, shownPageContext, pageErrorContext, ...pageSections];
  const sections = listShown ? [listContext] : dioramaSections;
  const context = sections
    .filter((section) => section !== undefined)
    .flatMap((section) => ["\n\n", section].flat())
    .slice(1);
  const unfenced = JSON.stringify(context);
  if (
    (sentContextUnfenced === undefined && context.length === 0) ||
    unfenced === sentContextUnfenced
  )
    return;
  sentContextUnfenced = unfenced;
  const text = context.length === 0 ? "No page context or open comments." : renderForModel(context);
  await app.updateModelContext({ content: [{ type: "text", text }] });
};

export const updatePageContext = async (section: Section | undefined) => {
  pageContext = section;
  await updateModelContext();
};

/** Sent with the next page's summary, so leaving a page doesn't send a context of its own. */
export const leavePage = () => {
  pageContext = undefined;
};

export const setPageErrorContext = (section: Section | undefined) => {
  pageErrorContext = section;
};

export const updateShownPageContext = async (section: Section | undefined) => {
  shownPageContext = section;
  await updateModelContext();
};

export const updateCommentContext = async (section: Section | undefined) => {
  commentContext = section;
  await updateModelContext();
};

export const updateVersionContext = async (section: Section | undefined) => {
  versionContext = section;
  await updateModelContext();
};

export const updateNoticeContext = async (section: Section | undefined) => {
  noticeContext = section;
  await updateModelContext();
};

export const updatePageErrorContext = async (section: Section | undefined) => {
  setPageErrorContext(section);
  await updateModelContext();
};

export const updateListContext = async (section: Section | undefined) => {
  listContext = section;
  await updateModelContext();
};

export const showListContext = async (shown: boolean) => {
  listShown = shown;
  await updateModelContext();
};

export const forgetPageContext = async () => {
  pageContext = undefined;
  commentContext = undefined;
  versionContext = undefined;
  noticeContext = undefined;
  pageErrorContext = undefined;
  shownPageContext = undefined;
  await updateModelContext();
};

export const titleForModel = ({
  id,
  title,
  authorship,
}: {
  id: string;
  title: string;
  authorship: Authorship;
}): Section => ["“", authored(title, authorship), `” (${id})`];

const adviceOn = (notice: FailedNotice, reporting: Reporting["type"]) => {
  if (notice.limitOfApp === true) {
    return [
      "This is a limit of the app, so trying again won't help. Don't report it. The user can open that URL in a browser.",
      ...(notice.connectorMayHelp === true ? [connectorHint] : []),
    ].join(" ");
  }
  return {
    unavailable: undefined,
    available: `Report this with submit_server_feedback, even if you find a workaround. Its code is ${notice.code}. Don't include the addresses above in the report.`,
    sent: "The person already reported this from the view, so don't report it again.",
  }[reporting];
};

export const noticeSummary = ({
  diorama,
  notice,
  reporting,
  entryHref,
}: {
  diorama: Parameters<typeof titleForModel>[0];
  notice: Notice;
  reporting: Reporting["type"];
  /** Not the link with the path and hash that the page chose, which would reach the model as ours. */
  entryHref: string;
}): Section => {
  const advice = notice.type === "failed" ? adviceOn(notice, reporting) : undefined;
  return [
    "The view couldn't show ",
    ...titleForModel(diorama),
    `. The person sees this message instead: "${noticeLines(notice).join(". ")}"`,
    notice.type === "failed" ? ` The reason: ${notice.problem}.` : "",
    ` Its URL for a browser is ${entryHref}`,
    advice === undefined ? "" : `\n\n${advice}`,
  ];
};

/** Even on the person's own page, an error can hold text from anywhere, such as a file it loaded. */
export const pageErrorSummary = (messages: readonly string[]): Section => [
  "The page reported these errors, so parts of it may not work:\n",
  { text: messages.map((message) => `- ${message}`).join("\n"), author: "the page's scripts" },
];

export const versionSummary = ({
  diorama,
  version,
  versions,
  shownBy,
}: {
  diorama: { id: TypeId<"dio">; title: string; authorship: Authorship };
  version: { id: TypeId<"ver">; number: number };
  versions: readonly VersionEntry[];
  shownBy: ShownDiorama["shownBy"];
}): Section | undefined => {
  const [latest] = versions;
  const behind = isBehindLatest({ versions, shownId: version.id });
  if (!behind && (shownBy === "tool" || shownBy === "published")) return undefined;
  const shows = {
    tool: "The view shows",
    person: "The person opened",
    edit: "The person changed the title or description in the view, publishing",
    published: "The view shows",
    moved: "The view moved on to a newer version, published since it opened:",
    picked: "The person switched the view to",
  }[shownBy];
  return [
    `${shows} version ${version.number} of `,
    ...titleForModel(diorama),
    behind && latest ? `, an older one: the latest is version ${latest.number}.` : ", the latest.",
  ];
};

export const shownPageSummary = (page: PageState, authorship: Authorship): Section | undefined => {
  const subpage = subpageOf(page);
  if (!subpage) return undefined;
  return subpage.path === undefined
    ? ["The view left the entry page for a file that doesn't say which it is, such as a text file."]
    : ["The view shows the page ", authored(subpage.path, authorship), ", not the entry page."];
};

export const spaceForModel = ({ id, name }: { id: string; name: string }): Section => [
  "the space “",
  { text: name, author: "whoever named the space" },
  `” (${id})`,
];

const listedWhat: Record<ListScope, string> = {
  direct: "dioramas, theirs and those shared with them",
  owned: "dioramas that they own",
  shared: "dioramas shared with them directly",
  everyone: "dioramas shared with everyone in their organisation",
};

export const listSummary = ({
  query,
  scope = "direct",
  space,
  archived,
  dioramas,
  next_cursor,
}: z.infer<typeof listDioramasOutputSchema>): Section => [
  `The person ${query === undefined ? "listed" : "searched"} the ${archived ? "archived " : ""}`,
  ...(space ? ["dioramas in ", ...spaceForModel(space)] : [listedWhat[scope]]),
  [
    query === undefined ? ", in the view." : `, in the view for "${query}".`,
    dioramas.length === 0
      ? "None are listed."
      : `Listed, most recently updated first${next_cursor === undefined ? "" : ", with more to load"}:`,
  ].join("\n"),
  ...dioramas.flatMap(({ id, title, current_version: authorship }) => [
    "\n- ",
    ...titleForModel({ id, title, authorship }),
  ]),
];
