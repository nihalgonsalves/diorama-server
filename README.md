<img src="apps/server/src/assets/diorama.svg" width="96" height="96" alt="">

# diorama-server

**An open-source, self-hostable server for web apps and pages made with any AI agent.**

Create a dashboard in Claude, update it from Codex, and share it with friends or colleagues who use
ChatGPT or just a browser. Your pages live on your server, independent of the agent that created
them.

<picture>
  <source srcset="apps/server/src/assets/screenshots/chat-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="apps/server/src/assets/screenshots/chat-light.webp" alt="A chat next to the page that it made, where a team votes for an offsite in Berlin, Goa, or New York. Asked who’s voted so far, the agent answers from the votes on the page.">
</picture>

[Make your first diorama](./apps/server/content/docs/tutorials/first-diorama.mdx)

## Why use `diorama-server`?

- **Bring your own agent.** Any MCP client that supports tools can create and edit pages. Switch
  agents whenever you like.
- **Work together.** Share pages, see changes in real time, and leave comments for your agent to act
  on.
- **Private by default.** You decide who can view, comment, or edit. Each page runs in its own
  sandbox on a separate domain.
- **Self-hostable.** Run `diorama-server` on your own infrastructure with your team's existing
  identity provider (OIDC).

<picture>
  <source srcset="apps/server/src/assets/screenshots/library-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="apps/server/src/assets/screenshots/library-light.webp" alt="A library with three pinned dioramas, the offsite vote, a party’s tasks, and a quarterly report, above trip expenses, a word game that Jo shared, and slides about tea.">
</picture>

## Built on MCP

`diorama-server` uses the Model Context Protocol and its extensions to work with your agent.

- **MCP Apps** let you interact with pages directly in supported chats.
- **Resources** let you attach existing pages to a conversation.
- **Events** let agents receive comments as they happen, in clients that support them.
- **OAuth** lets you connect agents using your existing account.

Pages are ordinary HTML, CSS, and JavaScript, with a built-in runtime for persistent, shared data.
You can restore any published version.

## Self-hosting

Start with the
[Docker Compose guide](./apps/server/content/docs/how-to/self-hosting/docker-compose.mdx). You'll
need an OIDC provider and two domains.

`diorama-server` supports SQLite and PostgreSQL, with S3-compatible file storage. There's also an
experimental
[Cloudflare Workers deployment](./apps/server/content/docs/how-to/self-hosting/cloudflare.mdx).

[Choose a setup](./apps/server/content/docs/how-to/self-hosting/setup.mdx) ·
[All documentation](./apps/server/content/docs/index.mdx) ·
[Security model](./apps/server/content/docs/explanation/self-hosting/security.mdx)

## Development

With [mise](https://mise.jdx.dev) and Docker installed, run these commands from the repository root.
Setup installs dependencies and Playwright browsers, generates files, and trusts a local certificate
authority for HTTPS.

```sh
mise run setup
pnpm dev
```

Open <https://localhost:4000> or <https://hosted.localhost:4000>

[Contributing](./CONTRIBUTING.md) · [Architecture](./ARCHITECTURE.md)

## License

[AGPL-3.0-or-later](LICENSE)
