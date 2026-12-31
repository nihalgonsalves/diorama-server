# Deployment reference

A self-hosted deployment runs two Node servers behind a reverse proxy. They share a database and an
S3-compatible bucket. The [Docker Compose example](../deploy/compose) runs everything on one
machine. [Cloudflare Workers](workers.md) uses a different storage and deployment model.

See [environment variables](environment.md) for each setting, which server reads it and its default.

| Image command      | Responsibility                                       |
| ------------------ | ---------------------------------------------------- |
| `server` (default) | Web app, sign-in, API and MCP at `{APP_URL}/mcp`     |
| `content`          | Published pages and MCP Apps assets                  |
| `migrate`          | Database migrations, run before either server starts |

## Network

Both servers need the same public HTTPS origins, without paths, queries or fragments. The production
image sets `NODE_ENV=production`, which enables the domain checks.

| Setting       | Example                        | Route to                                   |
| ------------- | ------------------------------ | ------------------------------------------ |
| `APP_URL`     | `https://dioramas.example.com` | App server                                 |
| `CONTENT_URL` | `https://example.net`          | Send `*.example.net` to the content server |
| `EMBED_URL`   | `https://embed.example.net`    | Content server                             |

The content and embed origins must each have a different registrable domain from the app. Two
subdomains of `example.com` would share a site. The content domain needs wildcard DNS and a wildcard
TLS certificate.

On a shared domain, check the [Public Suffix List](https://publicsuffix.org/). If the parent is
missing, browsers can treat other people's subdomains as part of your site. `diorama-server` cannot
detect that risk.

**Incoming requests.** `TRUSTED_PROXY_HOPS` must match the number of reverse proxies in front of the
app. Too high a value lets clients choose the address used for rate limiting. Each app instance
counts OAuth requests independently.

**Outgoing requests.** The app fetches client-supplied URLs through `EGRESS_PROXY`. The proxy must
block private addresses. Use `none` only where the server cannot reach any private network.

## Page isolation

Preserve the content server's `Cross-Origin-Embedder-Policy`, `Document-Isolation-Policy` and
`Connection-Allowlist` headers. The proxy must leave them off its own responses, including error
pages. Pages embedded in the app require partitioned cookies (CHIPS), including Safari 26.2 or later
on Apple devices.

Both servers use the same `PAGE_SOURCES` JSON object. Each key replaces one list of allowed HTTPS
origins. For example, `{"connect":[]}` disables external connections governed by that directive and
keeps the [other defaults](../packages/core/src/config/page-sources.ts). The keys are `script`,
`style`, `font`, `media` and `connect`.

External assets need `Cross-Origin-Resource-Policy: cross-origin` or CORS permission with a
`crossorigin` tag. Pages can run inline scripts and send data to allowed destinations. See the
[security model](security.md) for browser limitations and navigation risks.

Both servers also use the same `VIEW_FONT_ORIGINS`, which lets MCP Apps views and all pages load the
chat's fonts, in addition to the `font` origins above. Include only the chat hosts' own asset
origins, since hosts may also allow scripts and styles from them in the view. Pages can load only
fonts from them. Set it to an empty string to allow none.

## Storage

**SQLite** uses an absolute file URL such as `file:///data/diorama.db`. Both servers and migrations
must share the same local volume and user, with write access to the directory. Run one instance of
each server on one machine. Network filesystems are unsupported. For a live backup, use SQLite's
`.backup` or `VACUUM INTO`. Copying the open file can lose writes.

**PostgreSQL 18 or later** uses a `postgres://` URL. Migrations create the `diorama_content` role
for the content server's database login. If the migration user cannot create roles, the role must
already exist with `NOLOGIN`. Live updates use `LISTEN` and `NOTIFY`, which require direct
connections or a session-mode pooler. Transaction pooling breaks notifications.

**File storage** requires separate credentials for the same bucket. The content server needs
read-only access. Limit the app key to that bucket. The store must verify `x-amz-checksum-sha256` on
PUT because uploads stream directly to storage. Backups must cover both the bucket and the database.

## Organisations and sign-in

`ORG_MODE` is permanent for a database. The default, `single`, gives one team access through its
OIDC provider. In `hosted`, each person gets a personal organisation.

### Single organisation

The OIDC callback is `{APP_URL}/auth/callback`. The organisation slug appears in links and cannot
change.

Exactly one rule determines who can sign in.

| Rule                       | Who gets access                                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `ORG_GROUP`                | People whose `groups` claim contains the specified value                                                             |
| `ORG_EMAIL_DOMAINS`        | People with a verified email address in a listed domain. Use only if the provider controls who gets those addresses. |
| `ORG_TRUST_ALL_USERS=true` | Everyone the provider authenticates                                                                                  |

Admin rights are separate. Set both `ORG_ADMIN_CLAIM` and `ORG_ADMIN_VALUES` or neither. For
example, `groups` and `["admins"]` grant admin rights to members of that group.

Only the provider's administrators should control the admin and `groups` claims. Spaces match groups
by name. If you reuse the name of a removed group, its new members can use the old group's spaces.

With refresh tokens (`offline_access`), `diorama-server` rechecks access about hourly during browser
use and when an MCP client refreshes its token. A missing admission claim ends access. Missing group
or admin claims remove those privileges. Logs identify missing claims. If the provider is
unreachable, access continues for up to 24 hours after the last confirmation and resumes when the
provider confirms access again.

Browsers require sign-in every 30 days. Without refresh tokens, MCP clients also require sign-in
after 30 days.

### Hosted organisations

**Anyone with an account at a configured provider can sign up.** There is no limit on the number of
accounts. The single-organisation admission and admin settings are unavailable.

`HOSTED_PROVIDER_CONFIG` is a JSON array in sign-in button order. Include at least one provider and
each type at most once.

```json
[
  { "type": "google", "clientId": "…", "clientSecret": "…" },
  { "type": "github", "clientId": "…", "clientSecret": "…" }
]
```

| Client                                                                                                   | Callback                         | Scopes                 |
| -------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------- |
| [Google web application](https://console.cloud.google.com/auth/overview)                                 | `{APP_URL}/auth/callback/google` | `openid email profile` |
| [GitHub OAuth app](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) | `{APP_URL}/auth/callback/github` | `user:email`           |

GitHub sign-in uses the verified primary email when available and otherwise displays the GitHub
login. Email addresses never link accounts. Invitations and account deletion notices require SMTP
and a sender address.

`diorama-server` checks the provider only at sign-in. Revoking the app at the provider leaves
existing sessions active. Removing the provider from the configuration ends access for its accounts.
Browser sessions and MCP grants expire after 30 days of inactivity.

## Operations

**Secret rotation.** `SERVER_SECRET` and `CONTENT_SECRET` each take a comma-separated list of
independent random secrets, newest first. Each value must be at least 32 characters. The content
server uses its own secrets for grant cookies.

Keep the previous `SERVER_SECRET` for 30 days. Removing it early can force inactive users to sign in
again 24 hours after the provider's last confirmation. Once removed, clients registered with that
secret must register again to reconnect. In hosted mode, older email unsubscribe links also stop
working.

**Health checks.** Both servers expose `/livez` (also `/healthz`) for liveness and `/readyz` for
database connectivity. Probe the servers directly. On a diorama host these paths refer to page
files.

**Telemetry.** Set `OTEL_EXPORTER_OTLP_ENDPOINT` on both servers to send traces and logs over
OTLP/HTTP. The exporter accepts credentials through `OTEL_EXPORTER_OTLP_HEADERS`. Sampling happens
at the collector because the servers export every trace.

## Compatibility

Published pages and deployments can depend on `runtime.v1`, version 1 of `diorama.json`, URLs and
setting names. MCP tools can change between releases because clients read their definitions again.
