# Changing Durable Objects

Production objects outlive releases, and tests always start with new ones. A change can pass every
test and still break existing dioramas.

## Tables

- Page data lives in each diorama's `Diorama` object. D1 has the same `page_*` tables from
  `storage-sqlite`, but its migrations don't reach the objects.
- `createTables` in `src/diorama-object.ts` runs only on an object's first write. Objects that
  already have tables keep the old ones, and no code upgrades them yet.
- To change a `page_*` table, add an upgrade that each object runs before it uses its tables. Test
  it on an object that has the old tables and data.

## Classes

- Classes are listed under `exports` in `apps/workers/src/workers.ts`. Get owner approval before you
  rename, move, or delete one: deleting a class
  [permanently deletes its data](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/).
- After any class change, including a new class, production can't be rolled back to an earlier
  release.
- `ChangeRelay` must store nothing, so that it can be replaced without losing data.

## Releases

Storage is deployed before the content and app Workers, so its operations in `src/wire.ts` must keep
working with the previous release of both.
