import { is } from "drizzle-orm";
import { getTableConfig as postgresTableConfig, PgTable } from "drizzle-orm/pg-core";
import { getTableConfig as sqliteTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";

import * as postgresSchema from "../packages/storage-postgres/src/schema.ts";
import * as sqliteSchema from "../packages/storage-sqlite/src/schema.ts";

type TableConfig = ReturnType<typeof postgresTableConfig> | ReturnType<typeof sqliteTableConfig>;

const firstIndexColumns = ({ columns, indexes, primaryKeys, uniqueConstraints }: TableConfig) =>
  new Set([
    ...columns.filter(({ primary, isUnique }) => primary || isUnique).map(({ name }) => name),
    ...[...primaryKeys, ...uniqueConstraints].map((key) => key.columns[0]?.name),
    ...indexes.map(({ config }) => {
      const [first] = config.columns;
      const isBtree = !("method" in config) || config.method === "btree";
      return isBtree && !config.where && first && "name" in first ? first.name : undefined;
    }),
  ]);

const missingIndexes = (storage: string, tables: TableConfig[]) =>
  tables.flatMap((table) => {
    const indexed = firstIndexColumns(table);
    return table.foreignKeys.flatMap((foreignKey) => {
      const columns = foreignKey.reference().columns.map(({ name }) => name);
      // Alone, an org narrows a search too little to help a longer key.
      const usable = columns.length === 1 ? columns : columns.filter((name) => name !== "org_id");
      if (usable.some((name) => indexed.has(name))) return [];
      return [
        `packages/${storage}/src/schema.ts: the foreign key ${table.name} (${columns.join(", ")}) has no index. ` +
          `Add a non-partial index that starts with ${usable.join(" or ")}, then run db:generate.`,
      ];
    });
  });

const missing = [
  ...missingIndexes(
    "storage-postgres",
    Object.values(postgresSchema)
      .filter((value) => is(value, PgTable))
      .map((table) => postgresTableConfig(table)),
  ),
  ...missingIndexes(
    "storage-sqlite",
    Object.values(sqliteSchema)
      .filter((value) => is(value, SQLiteTable))
      .map((table) => sqliteTableConfig(table)),
  ),
];
if (missing.length > 0) {
  process.stderr.write(`${missing.join("\n")}\n`);
  process.exitCode = 1;
}
