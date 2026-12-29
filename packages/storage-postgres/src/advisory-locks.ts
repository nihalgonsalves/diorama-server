import { sql } from "drizzle-orm";

import type { Transaction } from "./database.ts";

const seeds = { "org-files": 0, "org-data": 1, account: 2 };

export const lockUntilTransactionEnds = async (
  tx: Transaction,
  what: keyof typeof seeds,
  name: string,
) => {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${name}, ${seeds[what]}))`);
};
