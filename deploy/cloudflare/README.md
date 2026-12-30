# Deploy diorama-server to Cloudflare Workers

Use Workers Paid and [two separate domains](../../docs/deployment.md#network). Read the
[Workers limits and recovery notes](../../docs/workers.md) before storing data.

## Infrastructure

Keep [deployment settings](../../apps/workers/deployments/example.json) in your infrastructure
repository. The [Pulumi example](pulumi.ts.example) fits an existing TypeScript project with
`@pulumi/cloudflare` and a dedicated content zone. Set `accountId` and `contentZoneId` in the stack.
If you already manage these resources, reuse them.

| Infrastructure                           | Deployment setting                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| D1 database named `<namePrefix>`         | `databaseId` from the stack output                                        |
| R2 bucket                                | `files.bucket` from the `bucket` output and optional `files.jurisdiction` |
| Queue named `<namePrefix>-deliveries`    | `namePrefix` defaults to `diorama` in the example stack                   |
| App custom domain managed by `cf`        | `appUrl`, an HTTPS origin                                                 |
| Proxied wildcard DNS on the content zone | `contentUrl`, the HTTPS zone apex, and `contentZone`, the zone name       |

Keep visitor IP headers on the app zone for OAuth rate limiting. On the content zone, also disable
Web Analytics, JavaScript Detections and image transformations. They can inject scripts or let pages
fetch other sites through their own origin. Keep the
[isolation headers](../../docs/deployment.md#page-isolation) intact. Cloudflare serves `/cdn-cgi/`
before the Worker runs. In Firefox and Safari a click can still open that path in a pop-up and send
data out.
[Universal SSL](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/)
covers one subdomain level, including `embed.<content host>`.

Choose two distinct, unused numeric rate limit namespaces. Counters are shared across the account.
Set the
[object location hint](https://developers.cloudflare.com/durable-objects/reference/data-location/)
near D1 before creating any objects. Use `"{}"` for default page sources.

## Releases

Set [sign-in options](../../docs/deployment.md#organizations-and-sign-in) in `appSettings`. For the
first deployment, supply these environment variables to the deploy command through your secret
manager.

- `SERVER_SECRET` and `CONTENT_SECRET` must be independent random values of at least 32 characters
  each.
- Set `OIDC_CLIENT_SECRET` for `single` (the default) or `HOSTED_PROVIDER_CONFIG` for `hosted`.

From a pinned diorama-server checkout, authenticate with `pnpm exec cf auth login` in `apps/workers`
or set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for the deployment step.

```sh
pnpm install --frozen-lockfile
cd apps/workers
pnpm run build
pnpm run deploy /path/to/deployment.json --with-secrets
```

Omit `--with-secrets` on later releases to retain existing values. For
[rotation](../../docs/deployment.md#operations), supply all three variables and use the flag again.

The deploy command applies D1 migrations, then deploys storage before content and app. It doesn't
check that the app works, and a new domain can take a few minutes. Migrations must work with the
previous release. Rolling back code leaves the data in place. Don't roll back past a release that
adds a Durable Object class: Cloudflare
[refuses that](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/),
so fix the problem in a new release.

The [Worker definitions](../../apps/workers/src/workers.ts) own routes, bindings, schedules and the
queue consumer. [Cloudflare CLI](https://developers.cloudflare.com/cf/projects/) runs with
`--no-provision`. When switching from Wrangler, preserve the Worker names and the SQLite `Diorama`
export to keep the existing
[Durable Object namespace](https://developers.cloudflare.com/cf/wrangler/reference/). Open an
existing diorama after deployment to check page data and files.
