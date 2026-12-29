import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createTemplateDatabase } from "@diorama-server/storage-postgres/testing";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, Wait } from "testcontainers";
import type { TestProject } from "vitest/node";

const s3Bucket = "diorama";

const devCallback = "      - https://localhost:4000/auth/callback";
/** Each run stops its containers at the end, so checkouts can't share them. */
const checkoutId = createHash("sha256")
  .update(import.meta.dirname)
  .digest("hex")
  .slice(0, 8);
const containerName = (service: string) => `vitest-diorama-${checkoutId}-${service}`;

// Dex's issuer must name the port clients reach it on, so the port is known before Dex starts.
const testPort = 20_000 + (Number.parseInt(checkoutId, 16) % 10_000);
const testIssuer = `http://localhost:${testPort}/dex`;
const persistentIssuer = `http://localhost:${testPort + 10_000}/dex`;

const replaceOnce = (config: string, from: string | RegExp, to: string) => {
  const replaced = config.replace(from, to);
  if (replaced === config) throw new Error(`dev/dex/config.yaml no longer has ${String(from)}`);
  return replaced;
};

const postgresStorage = (host: string, login: string) => `storage:
  type: postgres
  config:
    host: ${host}
    port: 5432
    database: ${login}
    user: ${login}
    password: ${login}
    ssl:
      mode: disable`;

/** For test files that share the Dex on Postgres, which fails overlapping sign-ins of one person. */
const extraPeople = ["erin", "frank", "grace", "heidi", "ivan"]
  .map(
    (name, index) => `  - email: ${name}@example.com
    username: ${name}
    name: ${name}
    userID: 3f0c1d1e-5b0a-4c39-9d4e-0a6f1b2c3e0${index}
    groups: [staff]
    hash: "$2a$10$2b2cU8CPhOTaGrs1HRQuAueS7JTT5ZHsHSzYiFPm1leZck7Mc8T4W"
`,
  )
  .join("");

const startDex = async (name: string, issuer: string, storage: string) => {
  const devConfig = await readFile(new URL("../dev/dex/config.yaml", import.meta.url), "utf8");
  const config = [
    [/^issuer: .*$/m, `issuer: ${issuer}`] as const,
    [postgresStorage("dex-postgres", "dex"), storage] as const,
    [devCallback, `${devCallback}\n${devCallback}/google`] as const,
  ].reduce((text, [from, to]) => replaceOnce(text, from, to), devConfig);
  return new GenericContainer("ghcr.io/dexidp/dex:v2.46.1")
    .withName(containerName(name))
    .withReuse()
    .withCommand(["dex", "serve", "/etc/dex/config.yaml"])
    .withCopyContentToContainer([
      { content: `${config}${extraPeople}`, target: "/etc/dex/config.yaml" },
    ])
    .withExposedPorts({ container: 5556, host: Number(new URL(issuer).port) })
    .withWaitStrategy(Wait.forHttp("/dex/.well-known/openid-configuration", 5556))
    .start();
};

const runBuild = async (script: string) =>
  promisify(execFile)(process.execPath, [fileURLToPath(new URL(script, import.meta.url))]);

const buildBrowserAssets = async () =>
  Promise.all([
    runBuild("../apps/server/src/view/build.ts"),
    runBuild("../apps/content/src/build.ts"),
  ]);

export const setup = async (project: TestProject) => {
  await buildBrowserAssets();

  const smokescreen = await new GenericContainer("ghcr.io/stripe/smokescreen:v1.0.1")
    .withName(containerName("smokescreen"))
    .withReuse()
    .withExposedPorts(4750)
    .withWaitStrategy(Wait.forLogMessage("Self-connection detection initialized"))
    .start();

  const postgres = await new PostgreSqlContainer("postgres:19-alpine")
    .withName(containerName("postgres"))
    // Dropping a database flushes it to disk, which can outlast a hook's timeout on a busy machine.
    .withCommand(["postgres", "-c", "fsync=off", "-c", "full_page_writes=off"])
    .withReuse()
    .start();
  const template = await createTemplateDatabase(postgres.getConnectionUri());

  // Dex on Postgres fails some of one person's sign-ins when they overlap, as test files' do.
  const dex = await startDex("dex", testIssuer, "storage:\n  type: memory");
  const persistentDex = await startDex(
    "persistent-dex",
    persistentIssuer,
    postgresStorage(postgres.getIpAddress("bridge"), "test"),
  );

  const s3 = await new GenericContainer("chrislusf/seaweedfs:4.56")
    .withName(containerName("seaweedfs"))
    .withReuse()
    .withCommand(["server", "-ip.bind=0.0.0.0", "-s3", "-s3.config=/etc/seaweedfs/s3.json"])
    .withCopyFilesToContainer([
      {
        source: fileURLToPath(new URL("../dev/seaweedfs/s3.json", import.meta.url)),
        target: "/etc/seaweedfs/s3.json",
      },
    ])
    .withExposedPorts(8333)
    .withWaitStrategy(Wait.forHttp("/healthz", 8333))
    .start();
  const createBucket = await s3.exec([
    "sh",
    "-c",
    `echo 's3.bucket.list' | weed shell -master=localhost:9333 | grep -qw ${s3Bucket} || echo 's3.bucket.create -name ${s3Bucket}' | weed shell -master=localhost:9333`,
  ]);
  if (createBucket.exitCode !== 0)
    throw new Error(`Creating the bucket failed: ${createBucket.output}`);

  project.provide("oidcIssuer", testIssuer);
  project.provide("persistentOidcIssuer", persistentIssuer);
  project.provide("postgresUrl", postgres.getConnectionUri());
  project.provide("s3Endpoint", `http://${s3.getHost()}:${s3.getMappedPort(8333)}`);
  project.provide("postgresTemplateDatabase", template.templateDatabase);
  project.provide(
    "egressProxy",
    `http://${smokescreen.getHost()}:${smokescreen.getMappedPort(4750)}`,
  );

  return async () => {
    await template.drop();
    await Promise.all([
      dex.stop(),
      persistentDex.stop(),
      smokescreen.stop(),
      postgres.stop(),
      s3.stop(),
    ]);
  };
};
