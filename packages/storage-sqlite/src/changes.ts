import type { Changes, ChangeSource, ChangeTopic } from "@diorama-server/core/changes/change-feed";
import { changeTopicSchema } from "@diorama-server/core/changes/change-schemas";
import { eq, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as z from "zod/mini";

import type { Database } from "./database.ts";
import { oneRow, valueFor } from "./expressions.ts";
import {
  type accounts,
  type browserSessions,
  changes,
  dioramas,
  type grants,
  guestAccess,
} from "./schema.ts";

const changeColumns = <Subject extends SQL.Aliased | SQLiteColumn, Topic extends ChangeTopic>(
  subjectId: Subject,
  topic: Topic,
  change: Changes[Topic],
) => ({
  id: sql`null`.as(changes.id.name),
  subjectId,
  topic: valueFor(changes.topic, topic),
  change: valueFor(changes.change, change),
});

const sourceColumns = { subjectId: changes.subjectId, topic: changes.topic };
const sourcesSchema = z.array(z.object({ subjectId: z.string(), topic: changeTopicSchema }));

const recordings = new WeakSet<object>();

/** For statements that return `sourceColumns`. */
const announced = <Statement extends object>(statement: Statement) => {
  recordings.add(statement);
  return statement;
};

export const recordChange = <Topic extends ChangeTopic>(
  db: Database,
  { subjectId, topic, change }: ChangeSource<Topic> & { change: Changes[Topic] },
  condition = sql`true`,
) =>
  announced(
    db
      .insert(changes)
      .select(
        db
          .select(changeColumns(valueFor(changes.subjectId, subjectId), topic, change))
          .from(oneRow)
          .where(condition),
      )
      .returning(sourceColumns),
  );

export const recordChangeOfEachDiorama = (
  db: Database,
  topic: "access" | "comments" | "versions",
  isChanging: SQL | undefined,
) =>
  announced(
    db
      .insert(changes)
      .select(
        db
          .select(changeColumns(dioramas.id, topic, {}))
          .from(dioramas)
          .where(isChanging),
      )
      .returning(sourceColumns),
  );

/** Record before a guest or diorama row is deleted, or those who could read it aren't told. */
export const recordLibraryChange = (db: Database, isChanging: SQL | undefined) =>
  [
    announced(
      db
        .insert(changes)
        .select(
          db
            .selectDistinct(changeColumns(dioramas.orgId, "org-library", {}))
            .from(dioramas)
            .where(isChanging),
        )
        .returning(sourceColumns),
    ),
    announced(
      db
        .insert(changes)
        .select(
          db
            .selectDistinct(changeColumns(guestAccess.userId, "person-library", {}))
            .from(guestAccess)
            .innerJoin(dioramas, eq(dioramas.id, guestAccess.dioramaId))
            .where(isChanging),
        )
        .returning(sourceColumns),
    ),
  ] as const;

/** Record before deleting the rows, or their owners aren't told. */
export const recordAccountChange = (
  db: Database,
  table: typeof accounts | typeof browserSessions | typeof grants,
  isChanging: SQL | undefined,
) =>
  announced(
    db
      .insert(changes)
      .select(
        db
          .selectDistinct(changeColumns(table.userId, "account", {}))
          .from(table)
          .where(isChanging),
      )
      .returning(sourceColumns),
  );

export const announceChanges = (
  db: Database,
  announce: (sources: ChangeSource[]) => Promise<void>,
): Database => {
  const commit = db.batch.bind(db);
  const batch: Database["batch"] = async (statements) => {
    const results = await commit(statements);
    const answers = Object.values<unknown>(results);
    const sources = statements.flatMap((statement, index) =>
      recordings.has(statement) ? sourcesSchema.parse(answers[index]) : [],
    );
    if (sources.length > 0) await announce(sources);
    return results;
  };
  return Object.assign(db, { batch });
};
