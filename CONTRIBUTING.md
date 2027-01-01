# Contributing to diorama-server

Before opening a pull request, [run the checks](#check-your-changes) relevant to your change. In the
pull request, describe the problem, how you fixed it and how you tested the change.

## Run locally

Install [mise](https://mise.jdx.dev) and start Docker with Compose. Run setup from the repository
root.

```sh
mise run setup
```

Setup installs workspace dependencies, generates files, downloads Playwright browsers and uses
mkcert to trust a local certificate authority and issue HTTPS certificates. It also writes random
server secrets to `.env`, unless that file exists.

Start the development stack with `pnpm dev`. Docker Compose watches for changes and runs both modes
side by side.

| Mode                | App                             | Database   | MCP endpoint                        |
| ------------------- | ------------------------------- | ---------- | ----------------------------------- |
| Single organisation | <https://localhost:4000>        | PostgreSQL | `https://localhost:4000/mcp`        |
| Hosted              | <https://hosted.localhost:4000> | SQLite     | `https://hosted.localhost:4000/mcp` |

Both apps use [Dex](http://dex.localhost:5556/dex) locally: click a test account to sign in. In
hosted mode, choose Google first.

### Publish sample pages

In another terminal, run `pnpm dev:seed` to publish the [sample pages](packages/sample-pages/pages)
as Alice.

Use `pnpm dev:seed --hosted` for the hosted app. Rerunning the seed writes sample data and publishes
a new version only when files differ. It skips archived pages.

## Check your changes

| Command        | What it does                                                                                                                                                                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`   | Regenerates files, checks formatting, runs lint and checks types                                                                                                                                                                                               |
| `pnpm format`  | Formats files with oxfmt                                                                                                                                                                                                                                       |
| `pnpm codegen` | Regenerates the [environment reference](apps/server/content/docs/reference/self-hosting/environment.mdx), the project's description in the README and docs (from [`positioning.ts`](apps/server/src/shared/positioning.ts)), database schemas and Panda styles |
| `pnpm test`    | Runs Vitest. Testcontainers needs Docker and starts its own dependencies.                                                                                                                                                                                      |

### End-to-end tests

| Command                 | Coverage                                                             |
| ----------------------- | -------------------------------------------------------------------- |
| `pnpm test:e2e`         | Full Playwright suite                                                |
| `pnpm test:e2e:sqlite`  | Chromium and hosted projects with SQLite                             |
| `pnpm test:e2e:workers` | Chromium and hosted projects on the local Cloudflare Workers runtime |

Playwright builds the image and starts separate [test stacks](e2e/stacks). You can leave `pnpm dev`
running. The test stacks stay up between runs.

On Linux, and so in CI, WebKit skips the tests that open a diorama's page: Playwright's WebKit for
Linux keeps no cookies in cross-site frames. Run them on macOS.

`pnpm --filter @diorama-server/e2e stack:down` stops the test stacks and removes their volumes.
Append `single` or `hosted` to remove just that stack.

### Agent reviews

If you use a coding agent, ask it to run the
[`review-changes`](.agents/skills/review-changes/SKILL.md) skill before you open a pull request. It
covers bugs, simplifications, security and comments. `pnpm install` links the skills it needs,
except `simplify` and `code-review`, which are built into Claude Code. Other agents follow the
skill's descriptions instead.

### Examples in the docs

Show the interface with an `<Example>` that renders the real components with fictional data, so that
it stays current with the product. Use a screenshot only where components can't show it, such as a
published page.

To add a screenshot, capture it in `e2e/screenshots/docs.screenshots.ts`, list it in
`apps/server/src/docs/screenshot.tsx`, and use `<Screenshot>` with a `name` and `alt`.
`pnpm docs:screenshots` retakes them all, in light and dark. It needs Docker, and leaves the single
e2e stack running.

Markdown output leaves out examples and screenshots, and screen readers leave out what's inside an
example, so the text around them must work alone.

For signed-in readers, use their own name and organisation, but keep other people and spaces
fictional. Real ones would look like access that they have.

## Inspect the local stack

| Tool                             | Where to look                                                               |
| -------------------------------- | --------------------------------------------------------------------------- |
| MCP Inspector                    | Run `docker compose logs inspector` for the local URL with its access token |
| [Mailpit](http://localhost:8025) | Invitations and other email from the hosted app                             |
| [Aspire](http://localhost:18888) | Traces and logs until the dashboard container stops                         |

Both apps share Caddy for HTTPS, SeaweedFS for file storage and Smokescreen for outbound requests.
See [compose.yaml](compose.yaml) for the services and [Architecture](ARCHITECTURE.md) for how the
servers fit together.

### Page hosts

In single-organisation mode, `https://{diorama}.content.localhost:4002` opens the current version.
Use `https://{diorama}-{version}.content.localhost:4002` for a specific version. Omit the ID
prefixes. Hosted mode uses `hosted-content.localhost:4002` instead.

## Connect an MCP client

Use the [local MCP endpoint](#run-locally) for the mode you're testing.

### Test comment events

`diorama-server` publishes `comment.created` through
[MCP Events](https://modelcontextprotocol.io/extensions/events/overview). Clients can stream events,
poll or receive signed webhooks.

For Claude Code, add the server directly and start the client with
`CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1`. As of December 2026, connections through Claude's hosted
connectors don't forward events.

### Test MCP Apps through a tunnel

Remote chat hosts need a public endpoint. `pnpm dev:tunnel` exposes the single-organisation app and
its pages through a named Cloudflare tunnel. The test accounts and storage keys are public. Keep the
tunnel private to your testing and close it when finished.

1. Route `*.{zone}` to `http://localhost:4080` in the tunnel. Add a proxied `*` CNAME for
   `{tunnel id}.cfargotunnel.com`.
2. Copy [fnox.local.toml.tpl](fnox.local.toml.tpl) to `fnox.local.toml`. Set `TUNNEL_TOKEN`,
   `TUNNEL_CONTENT_DOMAIN` and `TUNNEL_APP_HOST`. The [fnox](https://fnox.jdx.dev) template reads
   the token from 1Password.
3. Run `pnpm dev:tunnel` in place of `pnpm dev`. Add `https://{TUNNEL_APP_HOST}/mcp` as a custom
   connector.

The app host, page hosts (`{diorama}-{version}.{zone}`) and MCP Apps host (`embed.{zone}`) share a
site under the zone's wildcard certificate.
[Production deployments](apps/server/content/docs/reference/self-hosting/network.mdx#domains)
require separate sites for the app and content.
