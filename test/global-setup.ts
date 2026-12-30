import { execFile } from "node:child_process";
import { glob, mkdir, mkdtempDisposable, readFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createTemplateDatabase } from "@diorama-server/storage-postgres/testing";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, RandomPortGenerator, Wait } from "testcontainers";
import type { TestProject } from "vitest/node";

const s3Bucket = "diorama";

const devCallback = "      - https://localhost:4000/auth/callback";
const ports = new RandomPortGenerator();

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

const startDex = async (storage: string) => {
  // Dex's issuer must name the port clients reach it on, so the port is known before Dex starts.
  const port = await ports.generatePort();
  const issuer = `http://localhost:${port}/dex`;
  const devConfig = await readFile(new URL("../dev/dex/config.yaml", import.meta.url), "utf8");
  const config = [
    [/^issuer: .*$/m, `issuer: ${issuer}`] as const,
    [postgresStorage("dex-postgres", "dex"), storage] as const,
    [devCallback, `${devCallback}\n${devCallback}/google`] as const,
  ].reduce((text, [from, to]) => replaceOnce(text, from, to), devConfig);
  const container = await new GenericContainer("ghcr.io/dexidp/dex:v2.46.1")
    .withCommand(["dex", "serve", "/etc/dex/config.yaml"])
    .withCopyContentToContainer([
      { content: `${config}${extraPeople}`, target: "/etc/dex/config.yaml" },
    ])
    .withExposedPorts({ container: 5556, host: port })
    .withWaitStrategy(Wait.forHttp("/dex/.well-known/openid-configuration", 5556))
    .start();
  return { container, issuer };
};

/** Renames each file into place, as another run's tests may be reading the last build. */
const runBuild = async (script: string, buildFolder: string) => {
  const outDir = fileURLToPath(new URL(buildFolder, import.meta.url));
  await mkdir(outDir, { recursive: true });
  await using staging = await mkdtempDisposable(join(outDir, "staging-"));
  await promisify(execFile)(process.execPath, [
    fileURLToPath(new URL(script, import.meta.url)),
    "--out-dir",
    staging.path,
  ]);
  for await (const file of glob("*/*", { cwd: staging.path })) {
    await mkdir(dirname(join(outDir, file)), { recursive: true });
    await rename(join(staging.path, file), join(outDir, file));
  }
};

const buildBrowserAssets = async () =>
  Promise.all([
    runBuild("../apps/server/src/view/build.ts", "../apps/server/build"),
    runBuild("../apps/content/src/build.ts", "../apps/content/build"),
  ]);

export const setup = async (project: TestProject) => {
  await buildBrowserAssets();

  const smokescreen = await new GenericContainer("ghcr.io/stripe/smokescreen:v1.0.1")
    .withExposedPorts(4750)
    .withWaitStrategy(Wait.forLogMessage("Self-connection detection initialized"))
    .start();

  const postgres = await new PostgreSqlContainer("postgres:19-alpine")
    // Dropping a database flushes it to disk, which can outlast a hook's timeout on a busy machine.
    .withCommand(["postgres", "-c", "fsync=off", "-c", "full_page_writes=off"])
    .start();
  await createTemplateDatabase(postgres.getConnectionUri());

  // Dex on Postgres fails some of one person's sign-ins when they overlap, as test files' do.
  const dex = await startDex("storage:\n  type: memory");
  const persistentDex = await startDex(postgresStorage(postgres.getIpAddress("bridge"), "test"));

  const s3 = await new GenericContainer("chrislusf/seaweedfs:4.56")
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
    `echo 's3.bucket.create -name ${s3Bucket}' | weed shell -master=localhost:9333`,
  ]);
  if (createBucket.exitCode !== 0)
    throw new Error(`Creating the bucket failed: ${createBucket.output}`);

  project.provide("oidcIssuer", dex.issuer);
  project.provide("persistentOidcIssuer", persistentDex.issuer);
  project.provide("postgresUrl", postgres.getConnectionUri());
  project.provide("s3Endpoint", `http://${s3.getHost()}:${s3.getMappedPort(8333)}`);
  project.provide(
    "egressProxy",
    `http://${smokescreen.getHost()}:${smokescreen.getMappedPort(4750)}`,
  );

  return async () => {
    await Promise.all([
      dex.container.stop(),
      persistentDex.container.stop(),
      smokescreen.stop(),
      postgres.stop(),
      s3.stop(),
    ]);
  };
};
