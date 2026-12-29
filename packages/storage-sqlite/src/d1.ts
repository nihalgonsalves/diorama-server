import type { SqliteClient, Statement } from "./database.ts";

type Bindable<Prepared> = {
  bind: (...values: unknown[]) => Prepared;
  raw: () => Promise<unknown[][]>;
};

export const createD1Client = <Prepared extends Bindable<Prepared>>(binding: {
  prepare: (sql: string) => Prepared;
  batch: (statements: Prepared[]) => Promise<{ results: Record<string, unknown>[] }[]>;
}): SqliteClient => {
  const prepare = ({ sql, params }: Statement) => binding.prepare(sql).bind(...params);
  return {
    read: async (statement) => prepare(statement).raw(),
    batch: async (statements) => {
      const results = await binding.batch(statements.map(prepare));
      // `batch` gives rows as objects, so two columns with one name become one.
      return results.map((result) => result.results.map((row) => Object.values(row)));
    },
  };
};
