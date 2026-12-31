import { inQuerySpan } from "@diorama-server/telemetry/spans";
import { type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { d1Codecs } from "drizzle-orm/d1/codecs";
import { drizzle } from "drizzle-orm/sqlite-proxy";

import { now, oneRow } from "./expressions.ts";
import { guards, orgs } from "./schema.ts";

export type Statement = { sql: string; params: unknown[] };

export type SqliteClient = {
  read: (statement: Statement) => Promise<unknown[][]>;
  /** All or none, with nothing from elsewhere between them. */
  batch: (statements: Statement[]) => Promise<unknown[][][]>;
};

const isGuardRefusal = (error: unknown): boolean =>
  error instanceof Error && (error.message.includes("guard_holds") || isGuardRefusal(error.cause));

const inSqliteSpan = async <Result>(statements: Statement[], work: () => Promise<Result>) =>
  inQuerySpan({ system: "sqlite", statements }, work);

export const createDatabase = (client: SqliteClient) => {
  const read = async (query: string, params: unknown[]) => {
    const statement = { sql: query, params };
    return inSqliteSpan([statement], async () => client.read(statement));
  };
  /** A refusal is an answer, so it doesn't mark the span as failed. */
  const batch = async (statements: Statement[]) => {
    const outcome = await inSqliteSpan(statements, async () => {
      try {
        return { type: "committed" as const, results: await client.batch(statements) };
      } catch (error) {
        if (isGuardRefusal(error)) return { type: "refused" as const, error };
        throw error;
      }
    });
    if (outcome.type === "refused") throw outcome.error;
    return outcome.results;
  };
  return drizzle(
    {
      all: read,
      get: async (query, params) => (await read(query, params))[0],
      run: read,
      batch: async (queries) => {
        const results = await batch(queries);
        return results.map((rows, index) => (queries[index]?.method === "get" ? rows[0] : rows));
      },
    },
    { codecs: d1Codecs },
  );
};

export type Database = ReturnType<typeof createDatabase>;

/** `isInTime` fails a query that evaluates it after the time limit. */
export type Queries = { db: Database; isInTime?: SQL };

export type WriteStatement = BatchItem<"sqlite">;

type Results<Statements extends WriteStatement[]> = {
  [Index in keyof Statements]: Statements[Index]["_"]["result"];
};

export const commitIf = async <Statements extends WriteStatement[]>(
  db: Database,
  condition: SQL | undefined,
  ...statements: Statements
): Promise<{ type: "committed"; results: Results<Statements> } | { type: "refused" }> => {
  const guard = db
    .insert(guards)
    .select(sql`select 0 where not coalesce(${condition ?? sql`true`}, false)`);
  try {
    const [, ...results] = await db.batch([guard, ...statements]);
    return { type: "committed", results };
  } catch (error) {
    if (isGuardRefusal(error)) return { type: "refused" };
    throw error;
  }
};

const maxAttempts = 100;

/** In place of locks, which D1 can't hold between a read and a write. */
export const retryWhileStale = async <Outcome extends object>(
  attempt: () => Promise<Outcome | "stale">,
): Promise<Outcome> => {
  for (let count = 0; count < maxAttempts; count += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each attempt follows the last
    const outcome = await attempt();
    if (outcome !== "stale") return outcome;
    // oxlint-disable-next-line no-await-in-loop -- lets the writer that won finish
    await new Promise((wake) => {
      setTimeout(wake, Math.random() * Math.min(count * 2, 50));
    });
  }
  throw new Error(
    `The write failed after ${maxAttempts} attempts, because other writes changed the data first`,
  );
};

export const readNow = async (db: Database) => {
  const [clock] = await db.select({ now: sql`${now}`.mapWith(orgs.createdAt) }).from(oneRow);
  if (!clock) throw new Error("Reading the time returned no row");
  return clock.now;
};
