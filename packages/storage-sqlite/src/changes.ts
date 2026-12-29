import type { ChangeTopic, DioramaChanges } from "@diorama-server/core/changes/change-feed";
import { sql } from "drizzle-orm";

import type { Database } from "./database.ts";
import { eachOf, oneRow, valueFor } from "./expressions.ts";
import { changes } from "./schema.ts";

export type RecordedChange = { dioramaId: string; topic: ChangeTopic };

const recorded = new WeakMap<object, RecordedChange[]>();

export const recordChange = <Topic extends ChangeTopic>(
  db: Database,
  { dioramaId, topic, change }: { dioramaId: string; topic: Topic; change: DioramaChanges[Topic] },
  condition = sql`true`,
) => {
  const statement = db.insert(changes).select(
    db
      .select({
        id: sql`null`.as(changes.id.name),
        dioramaId: valueFor(changes.dioramaId, dioramaId),
        topic: valueFor(changes.topic, topic),
        change: valueFor(changes.change, change),
      })
      .from(oneRow)
      .where(condition),
  );
  recorded.set(statement, [{ dioramaId, topic }]);
  return statement;
};

export const recordChangeOfEach = <Topic extends ChangeTopic>(
  db: Database,
  {
    dioramaIds,
    topic,
    change,
  }: { dioramaIds: string[]; topic: Topic; change: DioramaChanges[Topic] },
) => {
  const statement = db.insert(changes).select(
    db
      .select({
        id: sql`null`.as(changes.id.name),
        dioramaId: sql<string>`value`.as(changes.dioramaId.name),
        topic: valueFor(changes.topic, topic),
        change: valueFor(changes.change, change),
      })
      .from(eachOf(dioramaIds)),
  );
  recorded.set(
    statement,
    dioramaIds.map((dioramaId) => ({ dioramaId, topic })),
  );
  return statement;
};

export const announceChanges = (
  db: Database,
  announce: (changes: RecordedChange[]) => Promise<void>,
): Database => {
  const commit = db.batch.bind(db);
  const batch: Database["batch"] = async (statements) => {
    const results = await commit(statements);
    // Includes changes whose condition didn't hold: watchers only read again.
    const changed = statements.flatMap((statement) => recorded.get(statement) ?? []);
    if (changed.length > 0) await announce(changed);
    return results;
  };
  return Object.assign(db, { batch });
};
