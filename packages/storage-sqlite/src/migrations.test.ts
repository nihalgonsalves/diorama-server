import { constants, DatabaseSync } from "node:sqlite";

import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it } from "vitest";
import { z } from "zod";

import { migrationsFolder } from "./migrate.ts";

const references = z.array(z.object({ parent: z.string(), child: z.string() }));

const childRowsChangedByDropping = (database: DatabaseSync) =>
  references.parse(
    database
      .prepare(
        `select distinct lower(reference."table") as parent, child.name as child
        from sqlite_schema as child, pragma_foreign_key_list(child.name) as reference
        where child.type = 'table' and lower(reference."table") <> lower(child.name)
          and reference.on_delete in ('CASCADE', 'SET NULL', 'SET DEFAULT')`,
      )
      .all(),
  );

const dropsAfterChangingIds = new Set([
  "20261231080829_spaces drops dioramas",
  "20261231080829_spaces drops diorama_versions",
]);

// D1 can't turn foreign keys off. There, dropping a table can change rows in other tables. A
// migration prevents this if it first gives the dropped rows other ids.
it("no migration drops a table while deleting its rows would change another table's", () => {
  using database = new DatabaseSync(":memory:");
  const changed: string[] = [];
  for (const { name, sql } of readMigrationFiles({ migrationsFolder })) {
    let rest = sql.join("\n").trim();
    while (rest !== "") {
      const before = childRowsChangedByDropping(database);
      const dropped = new Set<string>();
      database.setAuthorizer((action, table) => {
        if (action === constants.SQLITE_DROP_TABLE && table !== null) {
          dropped.add(table.toLowerCase());
        }
        return constants.SQLITE_OK;
      });
      const statement = database.prepare(rest);
      database.setAuthorizer(null);
      statement.run();
      rest = rest.slice(statement.sourceSQL.length).trim();
      for (const { parent, child } of before) {
        const drop = `${name} drops ${parent}`;
        if (dropped.has(parent) && !dropsAfterChangingIds.has(drop)) {
          changed.push(`${drop}, which changes ${child}`);
        }
      }
    }
  }
  expect(changed).toStrictEqual([]);
});
