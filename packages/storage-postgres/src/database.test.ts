import type { PoolClient } from "pg";
import { expect, it, vi } from "vitest";

import { useTestDatabase } from "./testing.ts";

const getDb = useTestDatabase();

const ended = async (client: PoolClient) => {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  client.once("end", () => {
    resolve(undefined);
  });
  return promise;
};

it("lost connections, idle or in use, are replaced", async () => {
  const pool = getDb().$client;
  const [idle, inUse, admin] = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);
  idle.release();

  const lost = Promise.all([ended(idle), ended(inUse)]);
  await admin.query(
    `select pg_terminate_backend(pid) from pg_stat_activity
      where datname = current_database() and pid <> pg_backend_pid()`,
  );
  await lost;
  inUse.release();
  admin.release();

  await vi.waitFor(() => {
    expect(pool.totalCount).toBe(1);
  });
  await expect(pool.query("select 1 as one")).resolves.toMatchObject({ rows: [{ one: 1 }] });
});
