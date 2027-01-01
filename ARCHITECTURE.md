# Architecture

A diorama runs code written by its editors with the permissions of whoever opens it. To keep that
code from acting as the viewer elsewhere, diorama-server splits the app and the content it serves
across two separate registrable domains.

```mermaid
flowchart LR
  browser[Browser] -->|App pages and API| app[apps/server]
  agent[MCP client] -->|Tools and draft uploads| app
  agent -->|File downloads| content[apps/content]
  browser -->|Diorama pages and page data| content
  app --> db[(Metadata and page data)]
  content --> db
  app --> files[(Files)]
  content -->|Read| files
```

## How a diorama reaches the viewer

An agent creates or edits a diorama through MCP. It can publish changes directly or assemble a draft
over several requests. Publishing creates a version with its own file list. Versions and drafts of
the same diorama share unchanged files.

The app server handles sign-in, OAuth, sharing, and comments. Its browser UI frames each published
version on a distinct content origin, so versions have separate browser storage. A stable link opens
the current version at the top level. Draft previews have their own origins and are visible only to
their authors.

The content server checks access on each request for a diorama's files or page data. It adds the
page runtime and theme to the HTML and sets a sandbox and content security policy. The runtime lets
pages read, write, and watch data shared across versions of the same diorama.

In a chat, the MCP Apps view runs inside the host's sandbox. It frames a relay on the content
domain, which in turn frames the version. This gives the host one fixed origin to allow. See
[why chats show dioramas in nested frames](apps/server/content/docs/explanation/self-hosting/frame-architecture.mdx)
and the [security model](apps/server/content/docs/explanation/self-hosting/security.mdx).

## Organisations

All organisations share one app host and one MCP endpoint, `/mcp`. The app determines the
organisation from the URL path or the requested resource. A session has no current organisation, so
opening a guest link in one tab can't switch the organisation in another.

Each diorama belongs to one organisation and counts against its storage quota where one applies.
Groups and admin rights apply only within that organisation. Guests need a separate grant for each
diorama. The app has no global administrator role that grants access to everyone's content.

Links and connector configurations can outlive an account, so organisation slugs are permanent and
must never be reassigned. Personal organisations get random slugs to keep names and email addresses
out of URLs.

## Where code belongs

- `packages/protocol` defines contracts that cross deployables or origins, including messages
  between the page runtime, relay, and app.
- `packages/core` owns domain rules, authorisation, and storage interfaces. Both servers use it.
- `apps/server` serves MCP, the web app, and its oRPC API. Server components read through services.
  Browser writes go through the API. Contracts shared only within the app live in `src/shared`.
- `apps/content` serves diorama files and page data. Its `browser` directory contains the runtime
  and relay.
- The storage packages implement the interfaces in `core`. The two servers choose implementations at
  startup.

## Storage

The [Node deployment](apps/server/content/docs/reference/self-hosting/network.mdx) uses PostgreSQL
or SQLite for metadata and page data, and S3-compatible storage for files. PostgreSQL restricts the
content server through a database role. With SQLite, the content server restricts its own
connection.

On [Cloudflare Workers](apps/server/content/docs/how-to/self-hosting/cloudflare.mdx), D1 stores
metadata and R2 stores files. A Durable Object per diorama stores page data and notifies watchers of
changes. A separate class of object, one per org and person, only notifies watchers of their
libraries and accounts.
