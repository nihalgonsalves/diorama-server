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

In all Markdown files:

- Call the project `diorama-server`. Use “a diorama” for an individual creation.
- Document decisions that readers would struggle to reconstruct from the code. Link to primary
  sources for background and omit details that merely repeat the implementation.
- Put durable decisions in the relevant guide. Keep the README short, and update it for feature or
  setup changes.
- Use oxford commas.

In the docs and the app, make text that people will paste elsewhere, such as prompts, commands, and
addresses, easy to copy. In the docs, a blockquote is a prompt and gets a copy button, so don't use
one for anything else.

Important: do not write verbose comments. They should only be used to explain truly confusing
behaviour; anything better represented by more descriptive variable names, types, or function names
(and similar) should be done that way instead. Delete comments that say what a field, limit, or
schema option means; don't reword them.

Use “org” or “organisation” for the group that owns a diorama. Avoid “tenant” in code, UI, and docs.

## Code style

- Type safety is paramount. Use zod to verify unparsed data, not type assertions. Be pragmatic: it
  should not result in an unreadable mess either - ask for advice if unsure.
- Read all JSON, and write JSON that has a schema, with `jsonCodec` from
  `@diorama-server/core/json-codec`. oxlint refuses `JSON.parse`, and `JSON.stringify` with
  `satisfies`. The exceptions are `packages/protocol` and the page runtime in
  `apps/content/browser`, which cannot import it.
- Don't return `false` or `undefined` with a special meaning. Return a literal union, or a union
  discriminated by `type` if it carries more data.
- Do not record minor decisions which reference things in the agent chat with the user.
- Use modern ESNext and Node 26 APIs over older or Node-only ones: `Temporal` instead of `Date`,
  `Uint8Array` (`toBase64`/`fromBase64`) with `TextEncoder`/`TextDecoder` instead of `Buffer`, Web
  Crypto (`crypto.getRandomValues`, `crypto.randomUUID`), `fetch`/`Request`/`Response`,
  `AbortSignal.timeout`, `URL.canParse`, `Array.prototype.at`, `Object.groupBy`,
  `Promise.withResolvers`, and `using`/`await using`.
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
- One migration per branch. If reviews or subsequent requests need migration changes, amend the
  existing migration, or squash it at the end. The dev database can be dropped and re-seeded, or
  adjusted manually.

## Security

- Before you change an entry point, a trust boundary, or anything about sign-in, access, or content
  isolation, read
  [the security model](apps/server/content/docs/explanation/self-hosting/security.mdx). However: the
  security model is not fixed. Simplicity is favoured over catching every single edge case.
- Security reviews start from that file: check each promise that the change can affect, and say
  which ones you checked.

## Data fetching

- Use TanStack Query (via ORPC or direct MCP calls)
- No manual "loading" states for data, use queries or mutations

## Design

- No bare CSS colours, spacing, fonts, border radii, etc. Use design tokens.

## Browser support

- Target [Baseline widely available](https://web.dev/baseline) features plus browsers above about
  0.5% usage. In practice, that means the last two major iOS versions and evergreen Chrome, Edge,
  Firefox, and Safari on desktop and Android.
- Security checks may rely on features in that set and fail closed in older browsers instead of
  falling back. For example, cookie-authenticated requests with unsafe methods need
  `Sec-Fetch-Site: same-origin`, and are refused without it.

## Versioning

Like `runtime.v1`, any further runtime additions (themes, etc) should use versioning and hashing.

## Tests

- Put several test files in one `vitest run` command, because each run starts its own containers.
- Use the separate e2e stacks for Playwright. After testing, run
  `pnpm --filter @diorama-server/e2e stack:down`.
- Run focused Chromium tests during development. After a small fix, rerun only the affected tests.
  Include these limits when you brief subagents.
- e2e tests check behaviour, not layout: no bounding box, overflow, height, or position assertions.
  Check visual changes by looking, and take a screenshot only when you can't judge them otherwise.
- No mocks unless strictly necessary: DBs are tested against the real thing. Use interfaces and
  fakes for external dependencies,
- Avoid unit tests that map directly to the implementation, except for complicated algorithms. You
  can temporarily write unit tests to verify an implementation, but don't commit them or add them to
  the pull request unless they are necessary.

## Verification

Use E2E tests locally as spot checks and smoke tests. Full E2E runs are slow and not necessary
unless making a very large change. They should be reserved for exceptional cases, and otherwise left
to CI.

## Reviews

- After you implement a change, review it with the
  [`review-changes`](.agents/skills/review-changes/SKILL.md) skill.
- Put shared skills in `.agents/skills`, with a symlink in `.claude/skills`. Add third-party ones as
  dev dependencies pinned to a version or commit, and allow them under `permissions` in
  `pnpm-workspace.yaml`.

## Recency

- Always look up latest GitHub Actions, package versions, container tags, etc. Do not rely on your
  knowledge.

## Tooling

### Cloudflare Local Explorer

While the Workers e2e stacks run (`E2E_STORAGE=workers`), Wrangler's Explorer API gives access to
their local Cloudflare services: D1, R2, Durable Objects, and sent emails.

In the main checkout, it is at <http://localhost:4106/cdn-cgi/local/explorer/api> for the single
stack and <http://localhost:4206/cdn-cgi/local/explorer/api> for the hosted one. Worktrees use other
ports: see `E2E_WORKERS_PORT` in `e2e/src/stack-checkout.ts`.

Fetch the OpenAPI schema from that address to discover the available operations. Sent emails are at
`/local/email/sending`.
