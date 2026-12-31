# Changing the schema

- Every foreign key needs a non-partial index that starts with one of its columns. `org_id` counts
  only if it is the only column. `pnpm lint:foreign-keys` checks this.
