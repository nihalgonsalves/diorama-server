import { inspect } from "node:util";

import { sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { withoutQueryValues } from "./loggable-error.ts";
import { orgs } from "./schema.ts";
import { useTestDatabase } from "./testing.ts";

const getDb = useTestDatabase();

const userText = "what-a-person-wrote";

const failureOf = async (query: PromiseLike<unknown>): Promise<unknown> => {
  try {
    await query;
  } catch (error) {
    return error;
  }
  throw new Error("The query didn't fail");
};

const logged = (error: unknown) => inspect(withoutQueryValues(error), { depth: null });

it("a value that Postgres quotes in its message isn't logged", async () => {
  const error = await failureOf(getDb().execute(sql`SELECT ${userText}::uuid`));

  expect(inspect(error)).toContain(userText);
  expect(logged(error)).not.toContain(userText);
  expect(logged(error)).toContain("Failed query: SELECT $1::uuid");
  expect(logged(error)).toContain("code 22P02");
});

it("a value inside the query's text isn't logged", async () => {
  const error = await failureOf(getDb().execute(sql.raw(`SELECT 'it''s ${userText}'::uuid`)));

  expect(inspect(error)).toContain(userText);
  expect(logged(error)).not.toContain(userText);
  expect(logged(error)).toContain("Failed query: SELECT ?::uuid");
});

it("a value that Postgres quotes in its detail isn't logged, but the constraint is", async () => {
  const org = { slug: userText, name: userText, kind: "team" as const };
  await getDb().insert(orgs).values(org);
  const error = await failureOf(getDb().insert(orgs).values(org));

  expect(logged(error)).not.toContain(userText);
  expect(logged(error)).toMatch(/code 23505, table orgs, constraint \w+/);
});

it("a failed query is found among several errors", async () => {
  const error = await failureOf(getDb().execute(sql`SELECT ${userText}::uuid`));
  const several = new AggregateError([error, new Error("Storage is down")], "Two things failed");

  for (const output of [logged(several), logged([error])]) {
    expect(output).not.toContain(userText);
    expect(output).toContain("Failed query");
  }
  expect(logged(several)).toContain("Storage is down");
  expect(logged(several)).toContain("Two things failed");
});

it("a failed query is found inside another error, and the stack stays", async () => {
  const cause = await failureOf(getDb().execute(sql`SELECT ${`${userText}\n    at line 2`}::uuid`));
  const output = logged(new Error("Saving failed", { cause }));

  expect(output).not.toContain(userText);
  expect(output).toContain("Saving failed");
  expect(output).toContain("loggable-error.test.ts");
});
