import type { PageSources } from "@diorama-server/core/config/page-sources";
import { contentRequestLimit } from "@diorama-server/core/content/request-limit";
import { dataQuotas } from "@diorama-server/core/data/data-quotas";
import { maxDocumentBytes } from "@diorama-server/core/data/data-writes";
import { appIconLimits } from "@diorama-server/core/dioramas/app-icon";
import { thumbnailLimits } from "@diorama-server/core/dioramas/page-metadata";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import { dataLimits } from "@diorama-server/protocol/data";
import { downloadLimits } from "@diorama-server/protocol/runtime";
// TODO: use `with { type: "text" }` once Vite supports this
// oxlint-disable-next-line import/default -- ?raw imports the file's text, which is its declarations
import runtimeTypes from "@diorama-server/protocol/runtime-api?raw";
import type { McpServer } from "@modelcontextprotocol/server";
import { memorySkillFiles, SkillsExtension } from "@modelcontextprotocol/server/ext/skills";

import { viewTeardownTimeout } from "../shared/diorama-tools.ts";

import { modelOnly } from "./tool-results.ts";

const skillName = "diorama-pages";
const runtimeTypesFile = "runtime.d.ts";

const mib = (bytes: number) => bytes / 1024 / 1024;

const andFrom = (base: string, origins: readonly string[]) =>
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

const loadingGuide = (sources: PageSources) => `## What a page may load

The page runs under a content security policy. Anything it doesn't allow is blocked by the browser, with no error on the page.

- Scripts: ${andFrom("inline, or the diorama's own files", sources.script)}. eval and WebAssembly work.
- Stylesheets: ${andFrom("inline, or its own files", sources.style)}. Inline one from any other host, or publish it as one of the diorama's files.
- Fonts: ${andFrom("its own files or data: URIs", sources.font)}.
- Images, audio and video: ${andFrom("its own files, data: or blob: URIs", sources.media)}. Other remote images don't load, even ones a library's stylesheet names.
- A script, stylesheet, image, audio or video file from another host loads only if the host sends \`Cross-Origin-Resource-Policy: cross-origin\`, or if the host allows CORS and the tag has \`crossorigin\`.${hostTips(sources)}
- fetch, XMLHttpRequest, EventSource and WebSocket: ${andFrom("its own files and page data", sources.connect)}. Libraries such as Pyodide can fetch their own files from these hosts.
- Workers from its own files or blob: URLs; iframes of its own files only. Framed pages can use \`diorama\` too. Forms submit only to the diorama's own files; to use a form's values, handle submit in script, with preventDefault().`;

const guide = (types: string, sources: PageSources) => `# Diorama pages

## Every page

- Start with <!doctype html>, or the page renders in quirks mode and can't shrink to fit in chats.
- Listings take the diorama's title, description and thumbnail from index.html's <title>, <meta name="description" content="…"> (one sentence) and <meta property="og:image" content="…">. Give every page a title and description. Without an og:image, the thumbnail is a card with both, cut to a few lines, so say first what the page is for. Where a picture says more, such as for a chart, a game or a visual design, add an og:image that shows the page's subject rather than repeating its title: a ${thumbnailLimits.formats} file of the diorama at a path relative to index.html, at most ${mib(thumbnailLimits.maxBytes)} MiB, ideally 1200×630, such as an SVG you write. Everyone who can open the diorama sees it, so keep out page data that only some of them may read.
- People can install a diorama as an app from its own host, with its title as the name. To customise the app, add "app" to a diorama.json beside index.html, with any of these keys: \`{"version": 1, "app": {"short_name": "Chores", "display": "standalone", "theme_color": "#1a2b3c", "icon": "icon.svg"}}\`. display is standalone (the default) or minimal-ui. icon is a square ${appIconLimits.formats} file of the diorama, at most ${appIconLimits.maxBytes / 1024} KiB and ideally at least 512×512 (give an SVG width and height attributes). Fill it to the edges, and keep what matters in the middle 80%, because devices crop it. A web app manifest that the page links itself is ignored.
- The names _diorama, _headers and _redirects are reserved in the main folder: a publish with one fails.
- A folder's index.html opens at /folder/. /folder redirects there. A 404.html next to the main index.html shows for addresses with no file. It can show at any depth, so use absolute paths for its files, such as /style.css.

${loadingGuide(sources)}

## Themes

Pages are shown in light and dark, following the viewer or the chat. Declare \`color-scheme: light dark\` on :root and choose colours with \`light-dark()\` or system colours (Canvas, CanvasText), never fixed light-only colours. In chats, \`prefers-color-scheme\` may follow the system rather than the chat.

Every page gets the theme's variables without a link of its own, named as the MCP Apps style variables. Use them, such as \`var(--color-text-primary)\` and \`var(--font-sans)\`, to match the app and the chat: chats that send styles replace the theme's values, and the variables the page sets itself replace both. The theme's colours follow the page's \`color-scheme\`. The variables are:

- \`--color-{background,text,border}-{primary,secondary,tertiary,inverse,ghost,info,danger,success,warning,disabled}\` and \`--color-ring-{primary,secondary,inverse,info,danger,success,warning}\`
- \`--color-background-brand\` with \`--color-text-on-brand\` on it
- \`--font-sans\`, \`--font-mono\`, \`--font-weight-{normal,medium,semibold,bold}\`, \`--font-text-{xs,sm,md,lg}-{size,line-height}\` and \`--font-heading-{xs,sm,md,lg,xl,2xl,3xl}-{size,line-height}\`
- \`--border-radius-{xs,sm,md,lg,xl,full}\`, \`--border-width-{regular,thick}\` and \`--shadow-{hairline,sm,md,lg}\`
- \`--space-{0-5,1,2,3,4,6,8}\`

## The runtime

Every page has it, in the browser and in chats alike, without a script tag of its own: it sets the global \`diorama\` before the page's own scripts run. \`await diorama.use(name)\` returns a capability, or null where it isn't offered or its name is unknown:

- "link" ({ open(url) }) opens a link, in the browser and in chats that support it. It resolves to "refused" if the chat refuses, and to "opened" otherwise. In the browser it always resolves to "opened", as the browser doesn't say if it blocked the link.
- "model.message" ({ send(text) }) and "model.context" ({ set(text) }) work in chats that support them. Where someone else published a version of the diorama, or of one it was copied from, or wrote page data, the page's messages wait for the person to confirm them, and send resolves to "refused" if they or the chat refuse it, and to "sent" otherwise.
- "download" ({ save({ name, content, type }) }) saves a file of at most ${mib(downloadLimits.maxBytes)} MiB, whose content is a string or a Blob, in the browser and in chats that support it. In chats it resolves to "saved", or to "refused" if the chat refuses or the person cancels. In the browser it resolves to "started", as the browser doesn't say more. Use it, not a link with a download attribute, which chats block.
- "data" is page data, below.

In chats, \`diorama.onteardown = async () => {…}\` runs before the page is removed, for up to ${viewTeardownTimeout.total("seconds")} seconds.

To copy text, call \`navigator.clipboard.writeText(text)\` from a click. It works in the app and in chats that allow it, so handle a rejection, for example by showing the text to select.

\`element.requestFullscreen()\` fills the whole screen with one element, such as a slide. A click must start it. For a slideshow, a game or a video, offer it with a button such as "Present". Show the button only if \`document.fullscreenEnabled\` is true, and handle a rejected promise. It works when the diorama is open in a browser. Some chats refuse it, including Claude's. A chat's own control to expand the diorama fills only the chat's window.

\`element.requestPointerLock()\` has the same limits. Handle a rejected promise and the \`pointerlockerror\` event.

In the app, the address bar and the page share their hash. A link such as \`{diorama.url}#costs\` opens the page at that hash. To link to parts of a page, give elements ids. To link to views, read \`location.hash\` when the page loads and on \`hashchange\`. To change the hash, use a link or set \`location.hash\`. The app does not see changes made with \`history.pushState\` or \`replaceState\`. Do not use hashes that start with \`#_diorama/\`: they are the app's, such as the one that opens its share dialog.

In chats that support context, you hear with the person's next message of scripts that fail in the page shown and of what its policy blocks.

In the app and in chats, where the page is shown as the diorama rather than as one version, a newer version replaces it as soon as it's published, unless the page has unsaved data writes or a \`beforeunload\` handler that calls \`event.preventDefault()\`; the person is then offered the newer version instead. Guard unsaved input that way, as on any site, and keep those handlers free of side effects: they also run when nothing is leaving. Opened on the diorama's own host instead, a page moves to the newest version when it next loads.

## Page data

\`const db = await diorama.use("data")\` returns a store shared by everyone who can open the diorama, live in the browser and in chats, or null where there is none. It rejects if the server can't be reached: call it again to try again. Data is kept across versions. To start it with data, publish first and then call write_data, rather than writing it from the page; read_data and query_data show what people entered.

In a draft's preview, \`diorama.use("data")\` resolves to null.

- Documents are JSON objects at paths that alternate collection and id, such as "tasks/t1" or "boards/b1/cards/c1". \`db.collection("tasks")\` and \`db.doc("tasks/t1")\` make references; \`collection.doc()\` makes one with a new random id.
- \`await ref.get()\` returns a snapshot with the properties id, path, exists, data (the object, or null), version (null if it doesn't exist), createdBy and updatedBy (who wrote it: { id, name }, or null if it doesn't exist), createdAt and updatedAt (times the server sets on each write, as ISO strings such as "2026-01-31T09:30:00.000Z"; pages can't set them, and they are null if it doesn't exist). Snapshots aren't references: write through \`db.doc(snapshot.path)\`.
- Every write must give the version it replaces as ifVersion, copied from the last snapshot or write result. Versions count changes to all of the diorama's data, so a document's version can jump by more than one: never work it out. \`ref.set(data, { ifVersion: null })\` creates, \`ref.set(data, { ifVersion })\` replaces, \`ref.update(fields, { ifVersion })\` replaces top-level fields of a document that exists, and \`ref.delete({ ifVersion })\` deletes. Each resolves to { version }. \`db.batch().set(ref, data, opts).update(ref, fields, opts).delete(ref, opts).commit()\` applies up to ${dataLimits.maxWritesPerBatch} writes all together or none.
- Failures reject with an error whose \`code\` says why: "conflict" (someone changed it first; \`error.currentVersion\` is its version now), "forbidden" (the rules don't allow it), "too-large" (a document over ${maxDocumentBytes / 1024} KiB), "quota-exceeded" (the diorama holds ${dataQuotas.maxDocuments} documents or ${mib(dataQuotas.maxBytes)} MiB, or ${dataQuotas.perPerson.maxDocuments} documents or ${mib(dataQuotas.perPerson.maxBytes)} MiB last written by one person other than the owner, or the dioramas of a personal organisation hold ${mib(personalOrgLimits.maxDataBytes)} MiB together), "rate-limited" (over ${dataQuotas.writes.count} writes a minute, ${dataQuotas.writes.perAuthor} per person, over ${contentRequestLimit.requests} requests in ${contentRequestLimit.periodSeconds} seconds by one person, files included, or too many calls at once), "invalid" or "unavailable".
- Queries: \`db.collection("tasks").where("done", "==", false).orderBy("due").limit(20).get()\` returns { docs, size, empty, hasMore }, where docs are snapshots as above. Filters are ==, !=, <, <=, >, >=, in and array-contains on top-level fields, at most ${dataLimits.maxFilters}, with texts of at most ${dataLimits.maxFilterTextLength} characters; <, <=, > and >= only match values of the same type. \`orderBy(field, "desc")\` sorts in reverse; ties sort by path. The names \`$createdAt\` and \`$updatedAt\` sort and filter by the server's times, such as \`orderBy("$createdAt", "desc")\`; their filter values are ISO strings, such as \`new Date(ms).toISOString()\`. Documents without a field the query filters or sorts on are left out, even for !=. limit is at most ${dataLimits.maxQueryLimit}, which is also the default, and a very large result can end sooner. hasMore is true if matching documents were left out: the page must then show that the list is incomplete. There is no paging: split data that could grow past it into several collections, such as one per board or month.
- Live: \`ref.onSnapshot(next, onError)\` on a document or a query calls next with what \`get()\` returns: the current state first, then again after every change by anyone. It returns a function that stops it. onError gets an error with a code if it ends for good; brief disconnects reconnect by themselves.
- When a person's access ends while the page is open, as when their session does, data calls reject with "unavailable". The page is then reloaded, or the person is asked to reload or sign in. If a write fails, say that the change wasn't saved, but don't add a sign-in or reload prompt.
- \`db.user\` is the viewer: { id, name, role }, the role one of viewer, commenter, editor or owner, each including the ones before it. A space can own a diorama: everyone who can use the space then has the role owner here, and what these rules say about the owner is true of each of them. Documents under "data/users/{db.user.id}/" are theirs alone, hidden even from the owner, who can see only how much there is, and delete all of it.
- People choose their own names. Insert a name as text (\`textContent\`), never as HTML, and compare ids, not names. A name is null if the person has none or their account is gone, so have a text to show instead. Each read gives the current name, so don't store names. Pages can't list members or look up a name by id.

## Rules

A diorama starts private to its owner. No tool can change who can open it without the owner's approval. If there is a propose_sharing tool, it asks the owner to approve new viewers and commenters. The owner can always change access in the browser, in a dialog that the diorama's share_url opens, where they give people in their organisation, or everyone in it, the role of viewer, commenter or editor. If the owner asks to share it, propose sharing or give them that link. If a space owns the diorama, the space decides who can open it, and nobody can share it. If a page is for other people, write rules for them.

Without rules, only the owner may read or write anything outside "data/users/". Rules go in a diorama.json beside index.html; a publish with an invalid one fails with a message starting "diorama.json:", and nothing is published. It's served like the other files, so keep nothing secret in it. The rules of the diorama's latest version apply to all its versions.

\`\`\`json
{"version": 1, "data": {"rules": [{"path": "tasks", "read": "viewer", "write": "viewer"}]}}
\`\`\`

- Each rule sets read, write (set, update and delete) or both, naming the least role allowed at and under its path. For each of read and write, the longest matching rule that sets it decides.
- Read rules go on collections and cover their documents, so a query's results are all readable or none.
- A "{self}" segment matches every user's id but gives its access only to the user whose id it is; for anyone else's, only the owner may.
- Rules can't look inside documents: to let people change only their own entries, key the entries by user id.

Common rules:

- A list everyone edits: \`{"path": "tasks", "read": "viewer", "write": "viewer"}\`.
- Everyone reads, editors change: \`{"path": "posts", "read": "viewer", "write": "editor"}\`.
- One document per person, such as a vote, an RSVP or a profile, that everyone reads and only its person writes: \`{"path": "votes", "read": "viewer"}\` and \`{"path": "votes/{self}", "write": "viewer"}\`, with the page writing \`db.doc("votes/" + db.user.id)\` and counting votes with a query on "votes".
- A collection per person that only they read and write, and the owner too: \`{"path": "drafts/{self}/items", "read": "viewer", "write": "viewer"}\`. For data even the owner mustn't see, use "data/users/{db.user.id}/…", which needs no rule.

## Patterns

- Render from \`onSnapshot\`, not from what the page wrote: every change, the page's own included, arrives there.
- Optimistic updates: show a change at once, write it with the version from the latest snapshot, and on failure show the latest snapshot again with a message.
- Conflicts: when two people edit the same document, show the latest and let the viewer apply their change again. Where a change can be recomputed, such as a counter or a toggle, retry instead:

\`\`\`js
async function increment(ref, field) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = await ref.get();
    const data = snapshot.data ?? {};
    try {
      return await ref.set({ ...data, [field]: (data[field] ?? 0) + 1 }, { ifVersion: snapshot.version });
    } catch (error) {
      if (error.code !== "conflict") throw error;
    }
  }
  throw new Error("Too many people changed it at once");
}
\`\`\`

- Separate documents conflict less than one big one: give each item its own document rather than an array in a shared one.
- To show the newest first, sort by \`$createdAt\` rather than storing a time with each document. Documents created in one batch share a time, so they sort by path.
- To assign things to people, let each person add themselves: with the rules \`{"path": "people", "read": "viewer"}\` and \`{"path": "people/{self}", "write": "viewer"}\`, the page creates \`db.doc("people/" + db.user.id)\` with \`{}\` if it doesn't exist. Offer the people in "people" by their document's \`createdBy.name\`, and store the id of the person chosen. Don't create these documents with write_data: \`createdBy\` would be you.

## Types

${types}
`;

const skillDescription =
  "How to write diorama pages: page metadata, what a page may load, themes, the page runtime and its types, page data, data rules and patterns. Use before creating or publishing a diorama's pages.";

const pageEssentials = (
  sources: PageSources,
) => `How to write pages, in short. Call page_guide (or read the ${skillName} skill) before using the runtime or page data: it has the full guide, the runtime's types, data rules and patterns.
- Start every page with <!doctype html>. Give it a <title> and a one-sentence <meta name="description">: listings show them, on a card if the page names no thumbnail in <meta property="og:image">.
- Pages are shown in light and dark: declare \`color-scheme: light dark\` on :root and use \`light-dark()\` or system colours, never fixed light-only colours. The theme's variables, such as \`var(--color-text-primary)\`, are always defined and match the app and the chat.
- Scripts load ${andFrom("inline or from the diorama's own files", sources.script)}; images ${andFrom("only from its own files, data: or blob: URIs", sources.media)}; and fetch reaches ${andFrom("only its own files and page data", sources.connect)}. page_guide lists the rest.
- Every page has the runtime's global \`diorama\`, without a script tag of its own. \`await diorama.use("data")\` returns a live store of JSON documents shared by everyone who can open the diorama, or null. Every write gives the version it replaces as ifVersion. Without rules in a diorama.json, only the owner may read or write. Seed data with write_data after publishing, not from the page.`;

export const createPageGuide = async (sources: PageSources) => ({
  skill: await SkillsExtension.load(
    memorySkillFiles({
      [`${skillName}/SKILL.md`]: `---\nname: ${skillName}\ndescription: ${JSON.stringify(skillDescription)}\n---\n\n${guide(`The runtime's TypeScript types are in [${runtimeTypesFile}](${runtimeTypesFile}).`, sources)}`,
      [`${skillName}/${runtimeTypesFile}`]: runtimeTypes,
    }),
    { strict: true },
  ),
  // For clients without skills; the skill holds the same guide.
  text: guide(`\`\`\`ts\n${runtimeTypes}\`\`\``, sources),
  essentials: pageEssentials(sources),
});

export type PageGuide = Awaited<ReturnType<typeof createPageGuide>>;

export const registerPageGuide = (server: McpServer, { text }: PageGuide) => {
  server.registerTool(
    "page_guide",
    {
      title: "Page guide",
      description: `How to write diorama pages in full: page metadata, what a page may load, themes, the page runtime and its TypeScript types, page data, data rules with examples, and patterns for live updates and conflicts. Call it before writing a page that uses the runtime or page data. It's the same text as the ${skillName} skill.`,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: modelOnly },
    },
    () => ({ content: [{ type: "text", text }] }),
  );
};
