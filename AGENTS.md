# AGENTS.md

@README.md

## Structure

- `packages/protocol` holds only what crosses deployables or origins, and depends on zod alone.
  Domain rules go in `packages/core`; contracts used only by the app, such as `/api`'s, go in
  `apps/server/src/shared`, which e2e imports.
- In `apps/server`, `src/browser` runs in browsers and `src/shared` in both browsers and the server,
  so neither imports server code. Each has its own tsconfig project.
- Server components in `apps/server/src/pages` only read, through the same services and `authorize`
  as everything else. Writes from the browser go through `/api`.

## Prose and comments

Important: do not write verbose comments. They should only be used to explain truly confusing
behaviour; anything better represented by more descriptive variable names, types, or function names
(and similar) should be done that way instead.

## Code style

- Type safety is paramount. Use zod to verify unparsed data, not type assertions. Be pragmatic: it
  should not result in an unreadable mess either - ask for advice if unsure.
- Read all JSON, and write JSON that has a schema, with `jsonCodec` from
  `@diorama-server/core/json-codec`. oxlint refuses `JSON.parse`, and `JSON.stringify` with
  `satisfies`. The exceptions are `packages/protocol` and the page runtime in
  `apps/content/browser`, which cannot import it.
- Do not record minor decisions which reference things in the agent chat with the user.
- Do not add excessive README info copying what's in code. This quickly goes out of date
- Use modern ESNext and Node 26 APIs over older or Node-only ones: `Temporal` instead of `Date`,
  `Uint8Array` (`toBase64`/`fromBase64`) with `TextEncoder`/`TextDecoder` instead of `Buffer`, Web
  Crypto (`crypto.getRandomValues`, `crypto.randomUUID`), `fetch`/`Request`/`Response`,
  `AbortSignal.timeout`, `URL.canParse`, `Array.prototype.at`, `Object.groupBy`,
  `Promise.withResolvers` and `using`/`await using`.
- No barrel files or `index.ts` re-exports. Packages export every module
  (`"exports": { "./*": "./src/*.ts" }`), so import from the file that defines a name, e.g.
  `@diorama-server/core/comments/comment-service`. Packages without TypeScript, such as
  `design-tokens`, export their files as they are.
- Browser-to-server calls on the app origin go through oRPC procedures, with zod input and
  `authorize` in the handler. Images, which `<img>` loads itself, are plain `GET` routes with the
  same checks. Never use React server functions (`"use server"`): each is an implicit public
  endpoint whose arguments are decoded before any check runs.
- Use modern React 19 features (use(), useEffectEvent to simplify effects, callback refs,
  transitions, action state, etc)

## Database

- Use Drizzle's typed builders, and the helpers in `packages/storage-postgres/src/expressions.ts`
  for what Drizzle lacks. If you repeat a raw snippet, add a helper there.
- Keep raw `` sql`…` `` for what neither can express, such as locks and JSON aggregates. `sql<T>` is
  an unchecked type assertion, so avoid it in the stores.

## Data fetching

- Use TanStack Query (via ORPC or direct MCP calls)
- No manual "loading" states for data, use queries or mutations

## Design

- No bare CSS colours, spacing, fonts, border radii, etc. Use design tokens.

## Browser support

- Target [Baseline widely available](https://web.dev/baseline) features plus browsers above about
  0.5% usage: in practice the last two major iOS versions and evergreen Chrome, Edge, Firefox and
  Safari on desktop and Android.
- Security checks may rely on features in that set and fail closed in older browsers instead of
  falling back. For example, cookie-authenticated requests with unsafe methods need
  `Sec-Fetch-Site: same-origin`, and are refused without it.

## Versioning

Like `runtime.v1`, any further runtime additions (themes, etc) should use versioning and hashing.

## Tests

- No mocks unless strictly necessary: DBs are tested against the real thing. Use interfaces and
  fakes for external dependencies,
- Avoid unit tests that map directly to the implementation, except for complicated algorithms. You
  can temporarily write unit tests to verify an implementation, but don't commit them or add them to
  the pull request unless they are necessary.

## Recency

- Always look up latest GitHub Actions, package versions, container tags, etc. Do not rely on your
  knowledge.

## Tooling

### Cloudflare Local Explorer

While the Workers e2e stacks run (`E2E_STORAGE=workers`), Wrangler's Explorer API gives access to
their local Cloudflare services: D1, R2, Durable Objects and sent emails.

In the main checkout, it is at <http://localhost:4106/cdn-cgi/local/explorer/api> for the single
stack and <http://localhost:4206/cdn-cgi/local/explorer/api> for the hosted one. Worktrees use other
ports: see `E2E_WORKERS_PORT` in `e2e/src/stack-checkout.ts`.

Fetch the OpenAPI schema from that address to discover the available operations. Sent emails are at
`/local/email/sending`.
