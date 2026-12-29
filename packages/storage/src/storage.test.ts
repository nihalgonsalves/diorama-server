import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inspect, promisify } from "node:util";

import { withoutQueryValues } from "@diorama-server/storage-postgres/loggable-error";
import { expect, it } from "vitest";

import { databaseLocationSchema } from "./database-location.ts";
import { openContentStorage, openStorage } from "./open-storage.ts";

const command = fileURLToPath(new URL("migrate-command.ts", import.meta.url));

const migrate = async (databaseUrl: string) =>
  promisify(execFile)(process.execPath, [command], { env: { DATABASE_URL: databaseUrl } });

it("migrates a SQLite file from several processes at once, and opens it for both servers", async () => {
  await using closing = new AsyncDisposableStack();
  const folder = await mkdtemp(path.join(tmpdir(), "diorama-"));
  closing.defer(async () => rm(folder, { recursive: true }));
  const { href } = pathToFileURL(path.join(folder, "diorama.db"));
  await Promise.all([migrate(href), migrate(href), migrate(href)]);
  await migrate(href);

  const location = databaseLocationSchema.parse(href);
  const app = openStorage(location);
  closing.defer(app.close);
  const content = openContentStorage(location);
  closing.defer(content.close);
  await expect(app.stores.drafts.listFiles("none")).resolves.toStrictEqual([]);
  await app.ping();
  await content.ping();
  await expect(content.stores.content.deleteExpired()).rejects.toThrow("not authorized");
});

it("a failed SQLite query's values aren't logged", async () => {
  const userText = "what-a-person-wrote";
  await using closing = new AsyncDisposableStack();
  const folder = await mkdtemp(path.join(tmpdir(), "diorama-"));
  closing.defer(async () => rm(folder, { recursive: true }));
  const file = path.join(folder, "empty.db");
  expect(() => openStorage({ type: "sqlite", path: file })).toThrow("unable to open database file");
  await writeFile(file, "");
  const { stores, close } = openStorage({ type: "sqlite", path: file });
  closing.defer(close);
  const error = await stores.drafts.listFiles(userText).catch((thrown: unknown) => thrown);
  const logged = inspect(withoutQueryValues(error), { depth: null });
  expect(logged).not.toContain(userText);
  expect(logged).toContain("no such table: draft_files");
});

it("refuses a location that isn't Postgres or an absolute file", () => {
  for (const url of [
    "file:diorama.db",
    "file://host/diorama.db",
    "file:///diorama.db?mode=ro",
    "mysql://db/diorama",
    "",
  ]) {
    expect(databaseLocationSchema.safeParse(url).success, url).toBe(false);
  }
});
