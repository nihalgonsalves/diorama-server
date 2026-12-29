import type { ChangeTopic, DioramaChanges } from "@diorama-server/core/changes/change-feed";
import { sql } from "drizzle-orm";

import type { Database } from "./database.ts";
import { oneRow, valueFor } from "./expressions.ts";
import { changes } from "./schema.ts";

export const recordChange = <Topic extends ChangeTopic>(
  db: Database,
  { dioramaId, topic, change }: { dioramaId: string; topic: Topic; change: DioramaChanges[Topic] },
  condition = sql`true`,
) =>
  db.insert(changes).select(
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
