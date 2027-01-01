## Every page

Start with the doctype, or the page renders in quirks mode and can't shrink to fit in chats.
Listings take the diorama's title, description, and thumbnail from index.html:

```html
<!doctype html>
<title>Chore chart</title>
<meta name="description" content="Who does what this week." />
<meta property="og:image" content="thumbnail.svg" />
```

- **Title and description:** give every page both. The description is one sentence.
- **Thumbnail:** without an og:image, it's a card with the title and description, cut to a few
  lines, so say first what the page is for. Where a picture says more, such as for a chart, a game,
  or a visual design, add an og:image that shows the page's subject rather than repeating its title.
  It's a {{thumbnailFormats}} file of the diorama at a path relative to index.html, at
  most {{thumbnailMib}} MiB, ideally 1200×630, such as an SVG you write. Everyone who can open the
  diorama sees it, so keep out page data that only some of them may read.
- **Reserved names:** _diorama, _headers, and _redirects are reserved in the main folder. A publish
  with one fails.
- **Folders:** a folder's index.html opens at /folder/. /folder redirects there.
- **Missing pages:** a 404.html next to the main index.html shows for addresses with no file. It can
  show at any depth, so use absolute paths for its files, such as /style.css.

### Install as an app

People can add a diorama to their phone's home screen or their computer's apps. It opens in its own
window, without the browser's address bar. They choose “Install as app…” in the diorama's menu, in a
browser that supports it. If the user is likely to open a diorama often, such as a tracker or a
game, tell them that they can install it.

This works for every diorama, with its title as the app's name. To customise the app, add "app" to a
diorama.json beside index.html, with any of these keys:

```json
{
  "version": 1,
  "app": {
    "short_name": "Chores",
    "display": "standalone",
    "theme_color": "#1a2b3c",
    "icon": "icon.svg"
  }
}
```

- **short_name** is for under the icon, where a long title is cut off.
- **display** is standalone (the default), or minimal-ui to keep a few browser controls, such as
  back and reload.
- **icon** is a square {{iconFormats}} file of the diorama, at most {{iconKib}} KiB and ideally at
  least 512×512 (give an SVG width and height attributes). Fill it to the edges, and keep what
  matters in the middle 80%, because devices crop it. Without one, the app has the same icon as
  every other diorama, so add one if people are likely to install it.

The server writes the manifest from these settings, and ignores one that the page links itself.

## What a page may load

The page runs under a content security policy. Anything it doesn't allow is blocked by the browser,
with no error on the page.

- **Scripts:** inline, or the diorama's own files{{scriptHosts}}. eval and WebAssembly work.
- **Stylesheets:** inline, or its own files{{styleHosts}}. Inline one from any other host, or
  publish it as one of the diorama's files.
- **Fonts:** its own files or data: URIs{{fontHosts}}.
- **Images, audio, and video:** its own files, data: or blob: URIs{{mediaHosts}}. Other remote
  images don't load, even ones a library's stylesheet names.
- **Files from another host:** a script, stylesheet, image, audio, or video file loads only if the
  host sends `Cross-Origin-Resource-Policy: cross-origin`, or if the host allows CORS and the tag
  has `crossorigin`.{{hostTips}}
- **fetch, XMLHttpRequest, EventSource, and WebSocket:** its own files and page
  data{{connectHosts}}. Libraries such as Pyodide can fetch their own files from these hosts.
- **Workers:** from its own files or blob: URLs.
- **iframes:** its own files only. Framed pages can use `diorama` too.
- **Forms** submit only to the diorama's own files. To use a form's values, handle submit in script,
  with preventDefault().

## Themes

Pages are shown in light and dark, following the viewer or the chat. Declare both on :root, and
choose colours with `light-dark()` or system colours (Canvas, CanvasText), never fixed light-only
colours:

```css
:root {
  color-scheme: light dark;
}
```

In chats, `prefers-color-scheme` may follow the system rather than the chat.

### Theme variables

Every page gets the theme's variables without a link of its own, named as the MCP Apps style
variables. Use them to match the app and the chat:

```css
body {
  color: var(--color-text-primary);
  font-family: var(--font-sans);
}
```

Chats that send styles replace the theme's values, and the variables the page sets itself replace
both. The theme's colours follow the page's `color-scheme`.

These are all of them, where braces list the alternatives. Use `--color-text-on-brand` on
`--color-background-brand`.

```text
--color-{background,text,border}-{primary,secondary,tertiary}
--color-{background,text,border}-{inverse,ghost,disabled}
--color-{background,text,border}-{info,danger,success,warning}
--color-ring-{primary,secondary,inverse}
--color-ring-{info,danger,success,warning}
--color-background-brand
--color-text-on-brand

--font-{sans,mono}
--font-weight-{normal,medium,semibold,bold}
--font-text-{xs,sm,md,lg}-{size,line-height}
--font-heading-{xs,sm,md,lg,xl,2xl,3xl}-{size,line-height}

--border-radius-{xs,sm,md,lg,xl,full}
--border-width-{regular,thick}
--shadow-{hairline,sm,md,lg}
--space-{0-5,1,2,3,4,6,8}
```

## The runtime

Every page has it, in the browser and in chats alike, without a script tag of its own: it sets the
global `diorama` before the page's own scripts run. Ask it for a capability by name. The result is
null where the capability isn't offered or its name is unknown:

```js
const link = await diorama.use("link");
await link?.open("https://example.com");

const message = await diorama.use("model.message");
await message?.send("The form is filled in.");

const context = await diorama.use("model.context");
await context?.set("The person is looking at March.");

const download = await diorama.use("download");
await download?.save({ name: "totals.csv", content: "a,b", type: "text/csv" });
```

- **link** opens a link, in the browser and in chats that support it. It resolves to "refused" if
  the chat refuses, and to "opened" otherwise. In the browser it always resolves to "opened", as the
  browser doesn't say if it blocked the link.
- **model.message** and **model.context** work in chats that support them. Where someone else
  published a version of the diorama, or of one it was copied from, or wrote page data, the page's
  messages wait for the person to confirm them. send resolves to "refused" if they or the chat
  refuse it, and to "sent" otherwise.
- **download** saves a file of at most {{downloadMib}} MiB, whose content is a string or a Blob, in
  the browser and in chats that support it. In chats it resolves to "saved", or to "refused" if the
  chat refuses or the person cancels. In the browser it resolves to "started", as the browser
  doesn't say more. Use it, not a link with a download attribute, which chats block.
- **data** is [page data](#page-data).

### Before the page is removed

In chats, this runs before the page is removed, for up to {{teardownSeconds}} seconds:

```js
diorama.onteardown = async () => {
  await saveDraft();
};
```

### Copy text

Call `navigator.clipboard.writeText(text)` from a click. It works in the app and in chats that allow
it, so handle a rejection, for example by showing the text to select.

### Full screen and pointer lock

`element.requestFullscreen()` fills the whole screen with one element, such as a slide. A click must
start it. For a slideshow, a game, or a video, offer it with a button such as "Present". Show the
button only if `document.fullscreenEnabled` is true, and handle a rejected promise. It works when
the diorama is open in a browser. Some chats refuse it, including Claude's. A chat's own control to
expand the diorama fills only the chat's window.

`element.requestPointerLock()` has the same limits. Handle a rejected promise and the
pointerlockerror event.

### Links to parts of a page

In the app, the address bar and the page share their hash. A link such as `{diorama.url}#costs`
opens the page at that hash.

- To link to parts of a page, give elements ids.
- To link to views, read `location.hash` when the page loads and on hashchange.
- To change the hash, use a link or set `location.hash`. The app does not see changes made with
  `history.pushState` or `history.replaceState`.
- Do not use hashes that start with `#_diorama/`: they are the app's, such as the one that opens its
  share dialog.

### Errors

In chats that support context, you hear with the person's next message of scripts that fail in the
page shown and of what its policy blocks.

### New versions

In the app and in chats, a page shown as the diorama, not as one version, is replaced by a newer
version as soon as that's published. If the page has unsaved data writes, or a beforeunload handler
that calls `event.preventDefault()`, the person is offered the newer version instead.

Guard unsaved input that way, as on any site, and keep those handlers free of side effects: they
also run when nothing is leaving. Opened on the diorama's own host instead, a page moves to the
newest version when it next loads.

## Page data

Page data is a store shared by everyone who can open the diorama, live in the browser and in chats:

```js
const db = await diorama.use("data");
```

It resolves to null where there is none, such as in a draft's preview. It rejects if the server
can't be reached: call it again to try again.

Data is kept across versions. To start it with data, publish first and then call write_data, rather
than writing it from the page. read_data and query_data show what people entered.

### Documents

Documents are JSON objects at paths that alternate collection and id, such as "tasks/t1" or
"boards/b1/cards/c1":

```js
const tasks = db.collection("tasks");
const task = db.doc("tasks/t1");
const newTask = tasks.doc(); // with a new random id
```

`await task.get()` returns a snapshot with these properties:

| Property             | Value                                           | If the document doesn't exist |
| -------------------- | ----------------------------------------------- | ----------------------------- |
| id, path             | Where it is                                     | The same                      |
| exists               | true                                            | false                         |
| data                 | The object                                      | null                          |
| version              | A number, for the next write                    | null                          |
| createdBy, updatedBy | Who wrote it, as { id, name }                   | null                          |
| createdAt, updatedAt | ISO strings, such as "2026-01-31T09:30:00.000Z" | null                          |

The server sets the times on each write; pages can't. Snapshots aren't references: write through
`db.doc(snapshot.path)`.

### Writes

Every write must give the version it replaces as ifVersion, copied from the last snapshot or write
result:

```js
await task.set(data, { ifVersion: null }); // creates
await task.set(data, { ifVersion }); // replaces
await task.update(fields, { ifVersion }); // replaces top-level fields
await task.delete({ ifVersion });
```

update needs a document that exists. Each call resolves to { version }.

Versions count changes to all the diorama's data, so a document's version can jump by more than one:
never work it out.

A batch applies up to {{batchWrites}} writes all together or none:

```js
await db
  .batch()
  .set(first, data, { ifVersion: null })
  .update(second, fields, { ifVersion: secondVersion })
  .delete(third, { ifVersion: thirdVersion })
  .commit();
```

### Failures

Failures reject with an error whose `code` says why:

| Code           | Why                                                                 |
| -------------- | ------------------------------------------------------------------- |
| conflict       | Someone changed it first. `error.currentVersion` is its version now |
| forbidden      | The rules don't allow it                                            |
| too-large      | The document is over {{documentKib}} KiB                            |
| quota-exceeded | The data is full, as below                                          |
| rate-limited   | Too many writes, requests, or calls at once, as below               |
| invalid        | The call isn't valid                                                |
| unavailable    | The server can't be reached, or the person's access ended           |

Data is full when one of these is reached:

- {{dataDocuments}} documents or {{dataMib}} MiB in the diorama
- {{personDocuments}} documents or {{personMib}} MiB last written by one person other than the owner
- {{personalOrgMib}} MiB in all the dioramas of a personal organisation

The rates are {{writesPerMinute}} writes a minute, {{personWritesPerMinute}} per person,
and {{requests}} requests in {{requestSeconds}} seconds by one person, files included.

When a person's access ends while the page is open, as when their session does, data calls reject
with "unavailable". The page is then reloaded, or the person is asked to reload or sign in. If a
write fails, say that the change wasn't saved, but don't add a sign-in or reload prompt.

### Queries

```js
const { docs, size, empty, hasMore } = await db
  .collection("tasks")
  .where("done", "==", false)
  .orderBy("due")
  .limit(20)
  .get();
```

- **Results:** docs are snapshots as above. limit is at most {{queryDocuments}}, which is also the
  default, and a very large result can end sooner.
- **hasMore** is true if matching documents were left out: the page must then show that the list is
  incomplete. There is no paging: split data that could grow past it into several collections, such
  as one per board or month.
- **Filters** are `==`, `!=`, `<`, `<=`, `>`, `>=`, `in`, and `array-contains` on top-level fields,
  at most {{filters}}, with texts of at most {{filterCharacters}} characters. `<`, `<=`, `>`, and
  `>=` only match values of the same type.
- **Order:** `orderBy(field, "desc")` sorts in reverse. Ties sort by path.
- **Times:** the names $createdAt and $updatedAt sort and filter by the server's times, such as
  `orderBy("$createdAt", "desc")`. Their filter values are ISO strings, such as
  `new Date(ms).toISOString()`.
- **Missing fields:** documents without a field the query filters or sorts on are left out, even for
  `!=`.

### Live updates

```js
const stop = ref.onSnapshot(next, onError);
```

On a document or a query, this calls next with what `get()` returns: the current state first, then
again after every change by anyone. It returns a function that stops it. onError gets an error with
a code if it ends for good. Brief disconnects reconnect by themselves.

### People

`db.user` is the viewer: { id, name, role }.

- **Roles** are viewer, commenter, editor, and owner, each including the ones before it. A space can
  own a diorama. Everyone who can use the space then has the role owner here, and what these rules
  say about the owner is true of each of them.
- **Private data:** documents under "data/users/{db.user.id}/" are theirs alone, hidden even from
  the owner, who can see only how much there is, and delete all of it.
- **Names:** people choose their own. Insert a name as text (`textContent`), never as HTML, and
  compare ids, not names. A name is null if the person has none or their account is gone, so have a
  text to show instead. Each read gives the current name, so don't store names.
- Pages can't list members or look up a name by id.

## Rules

Without rules, only the owner may read or write anything outside "data/users/". If a page is for
other people, write rules for them, in a diorama.json beside index.html:

```json
{
  "version": 1,
  "data": {
    "rules": [{ "path": "tasks", "read": "viewer", "write": "viewer" }]
  }
}
```

A publish with an invalid one fails with a message starting "diorama.json:", and nothing is
published. It's served like the other files, so keep nothing secret in it. The rules of the
diorama's latest version apply to all its versions.

- Each rule sets read, write (set, update, and delete) or both, naming the least role allowed at,
  and under its path. For each of read and write, the longest matching rule that sets it decides.
- Read rules go on collections and cover their documents, so a query's results are all readable or
  none.
- A "{self}" segment matches every user's id but gives its access only to the user whose id it is;
  for anyone else's, only the owner may.
- Rules can't look inside documents: to let people change only their own entries, key the entries by
  user id.

### Common rules

A list everyone edits:

```json
[{ "path": "tasks", "read": "viewer", "write": "viewer" }]
```

Everyone reads, editors change:

```json
[{ "path": "posts", "read": "viewer", "write": "editor" }]
```

One document per person, such as a vote, an RSVP, or a profile, that everyone reads and only its
person writes. The page writes `db.doc("votes/" + db.user.id)` and counts votes with a query on
"votes":

```json
[
  { "path": "votes", "read": "viewer" },
  { "path": "votes/{self}", "write": "viewer" }
]
```

A collection per person that only they read and write, and the owner too. For data even the owner
mustn't see, use "data/users/{db.user.id}/…", which needs no rule:

```json
[{ "path": "drafts/{self}/items", "read": "viewer", "write": "viewer" }]
```

### Who can open it

A diorama starts private to its owner. No tool can change who can open it without the owner's
approval.

- If there is a propose_sharing tool, it asks the owner to approve new viewers and commenters.
- The owner can always change access in the browser: the diorama's share_url opens a dialog for it.
  On a team's server, they can make members, or everyone in the organisation, viewers, commenters,
  or editors. On other servers, they can invite people by email as viewers or commenters.
- If the owner asks to share it, propose sharing or give them that link.
- If a space owns the diorama, the space decides who can open it, and nobody can share it.

## Patterns

- **Render from onSnapshot,** not from what the page wrote: every change, the page's own included,
  arrives there.
- **Optimistic updates:** show a change at once, write it with the version from the latest snapshot,
  and on failure show the latest snapshot again with a message.
- **Small documents** conflict less than one big one: give each item its own document rather than an
  array in a shared one.
- **Newest first:** sort by $createdAt rather than storing a time with each document. Documents
  created in one batch share a time, so they sort by path.

### Conflicts

When two people edit the same document, show the latest and let the viewer apply their change again.
Where a change can be recomputed, such as a counter or a toggle, retry instead:

```js
async function increment(ref, field) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = await ref.get();
    const data = snapshot.data ?? {};
    const next = { ...data, [field]: (data[field] ?? 0) + 1 };
    try {
      return await ref.set(next, { ifVersion: snapshot.version });
    } catch (error) {
      if (error.code !== "conflict") throw error;
    }
  }
  throw new Error("Too many people changed it at once");
}
```

### Assign things to people

Let each person add themselves, with these rules:

```json
[
  { "path": "people", "read": "viewer" },
  { "path": "people/{self}", "write": "viewer" }
]
```

The page creates `db.doc("people/" + db.user.id)` with `{}` if it doesn't exist. Offer the people in
"people" by their document's `createdBy.name`, and store the id of the person chosen. Don't create
these documents with write_data: createdBy would be you.

## Types

{{runtimeTypes}}
