import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createContentHosts } from "@diorama-server/core/content/content-hosts";
import { deletedPath, orgPath, viewerPath } from "@diorama-server/core/orgs/org-paths";
import { type TypeId, uuidFromTypeId } from "@diorama-server/core/type-ids";
import { build } from "vite";
import { z } from "zod";

import {
  composeEnvironment,
  localDatabaseId,
  projects,
  type StackName,
  stackNames,
} from "./stack-checkout.ts";

const stackOf = (name: StackName, callbackPath: string) => {
  const { ports } = projects[name];
  const generatedDir = new URL(`../stacks/${name}/generated/`, import.meta.url);
  return {
    ports,
    generatedDir,
    appUrl: new URL(`https://localhost:${ports.app}`),
    issuerUrl: new URL(`http://localhost:${ports.dex}/dex`),
    githubUrl: new URL(`http://localhost:${ports.github}`),
    caddyRootCertificate: new URL("caddy-root.crt", generatedDir),
    callbackPath,
  };
};

export const stacks = {
  single: stackOf("single", "/auth/callback"),
  hosted: stackOf("hosted", "/auth/callback/google"),
};

export const { appUrl, issuerUrl, caddyRootCertificate } = stacks.single;
/** Must match ORG_SLUG in stacks/single/compose.yaml. */
export const orgSlug = "e2e";
export const homeUrl = new URL(orgPath(orgSlug), appUrl).href;
export const deletedUrl = new URL(deletedPath(orgSlug), appUrl).href;
export const contentDomain = `content.localhost:${stacks.single.ports.content}`;
export const embedOrigin = `https://embed.${contentDomain}`;

const contentHosts = createContentHosts({
  contentUrl: new URL(`https://${contentDomain}`),
  embedUrl: new URL(embedOrigin),
});

export const dioramaOrigin = (id: TypeId<"dio">) => contentHosts.dioramaOrigin(uuidFromTypeId(id));

type Published = { id: TypeId<"dio">; current_version: { id: TypeId<"ver"> } };

export const versionOrigin = (diorama: Published) =>
  contentHosts.versionOrigin({
    dioramaId: uuidFromTypeId(diorama.id),
    versionId: uuidFromTypeId(diorama.current_version.id),
  });

export const versionUrl = (diorama: Published) =>
  new URL(viewerPath(orgSlug, diorama.id, diorama.current_version.id), appUrl).href;

export const hostBundle = new URL("host.js", stacks.single.generatedDir);

/** Dex on Postgres fails some of one person's sign-ins when they overlap, as tests' do. */
const memoryStorage: [string, string] = [
  `storage:
  type: postgres
  config:
    host: dex-postgres
    port: 5432
    database: dex
    user: dex
    password: dex
    ssl:
      mode: disable`,
  "storage:\n  type: memory",
];

const replaceOnce = (text: string, from: string | RegExp, to: string) => {
  const replaced = text.replace(from, to);
  if (replaced === text) throw new Error(`dev/dex/config.yaml no longer has ${String(from)}`);
  return replaced;
};

export const emailFinders = Array.from(
  { length: 32 },
  (_, index) => `finder-${String(index)}@example.com`,
);

/** The home page demo's people, for the docs' screenshots. */
export const demoPeople = {
  maya: "maya@example.com",
  jo: "jo@example.com",
  zoe: "zoe@example.com",
};

/** Appended to `staticPasswords`, so that must stay the last key in the file. */
const extraLogins = [
  ...emailFinders.map((email, index) => ({ email, name: `Finder ${String(index)}` })),
  ...Object.values(demoPeople).map((email) => ({
    email,
    name: email.charAt(0).toUpperCase() + email.slice(1, email.indexOf("@")),
  })),
]
  .map(
    ({ email, name }, index) => `  - email: ${email}
    username: ${email.slice(0, email.indexOf("@"))}
    name: ${name}
    userID: 3f0c1d1e-5b0a-4c39-9d4e-0a6f1b2c4${String(index).padStart(3, "0")}
    groups: [staff]
    hash: "$2a$10$2b2cU8CPhOTaGrs1HRQuAueS7JTT5ZHsHSzYiFPm1leZck7Mc8T4W"
`,
  )
  .join("");

const dexConfig = async (stack: (typeof stacks)[StackName]) =>
  `${(
    [
      [/^issuer: .*$/m, `issuer: ${stack.issuerUrl.href}`],
      memoryStorage,
      ["id: diorama-dev", "id: diorama-e2e"],
      ["name: diorama (dev)", "name: diorama (e2e)"],
      ["secret: diorama-dev-secret", "secret: diorama-e2e-secret"],
      ["https://localhost:4000/auth/callback", new URL(stack.callbackPath, stack.appUrl).href],
    ] satisfies [string | RegExp, string][]
  ).reduce(
    (config, [from, to]) => replaceOnce(config, from, to),
    await readFile(new URL("../../dev/dex/config.yaml", import.meta.url), "utf8"),
  )}${extraLogins}`;

export const storage = z
  .enum(["postgres", "sqlite", "workers"])
  .default("postgres")
  .parse(process.env["E2E_STORAGE"]);

const composeFiles = (stack: StackName, usedStorage = storage) => [
  "single/compose.yaml",
  ...(stack === "hosted" ? ["hosted/compose.yaml"] : []),
  ...(usedStorage === "sqlite" ? ["single/compose.sqlite.yaml"] : []),
  ...(usedStorage === "workers" ? ["single/compose.workers.yaml"] : []),
  ...(usedStorage === "workers" && stack === "hosted" ? ["hosted/compose.workers.yaml"] : []),
];

const composeArgs = (files: string[], args: string[]) => [
  "compose",
  ...files.flatMap((file) => [
    "--file",
    fileURLToPath(new URL(`../stacks/${file}`, import.meta.url)),
  ]),
  ...args,
];

const compose = async (stack: StackName, args: string[], files = composeFiles(stack)) =>
  promisify(execFile)("docker", composeArgs(files, args), {
    env: composeEnvironment(stack),
    maxBuffer: 64 * 1024 * 1024,
  });

const psql = [
  "postgres",
  "psql",
  "--username=postgres",
  "--set=ON_ERROR_STOP=1",
  "--quiet",
  "--tuples-only",
  "--no-align",
];

const sqliteScript = `
  import { DatabaseSync } from "node:sqlite";
  import { text } from "node:stream/consumers";
  const database = new DatabaseSync("/data/diorama.db", { timeout: 10_000 });
  const sql = (await text(process.stdin)).replaceAll(/:'(\\w+)'/g, ":$1");
  const rows = database.prepare(sql).all(Object.fromEntries(new URLSearchParams(process.argv[1])));
  console.log(rows.map((row) => Object.values(row).join("|")).join("\\n"));
`;

const d1ResponseSchema = z.object({
  result: z.tuple([z.object({ results: z.object({ rows: z.array(z.array(z.unknown())) }) })]),
});

const runSqlOnD1 = async (stack: StackName, text: string, variables: Record<string, string>) => {
  const params: string[] = [];
  const sql = text.replaceAll(/:'(\w+)'/g, (_, name: string) => {
    params.push(variables[name] ?? "");
    return "?";
  });
  const origin = `http://localhost:${composeEnvironment(stack).E2E_WORKERS_PORT}`;
  const path = `/cdn-cgi/local/explorer/api/d1/database/${localDatabaseId}/raw`;
  const response = await fetch(new URL(path, origin), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql, params }),
  });
  if (!response.ok) throw new Error(`SQL failed: ${await response.text()}`);
  const [{ results }] = d1ResponseSchema.parse(await response.json()).result;
  return results.rows.map((row) => row.join("|")).join("\n");
};

/** One statement, with each variable as `:'name'`. */
export const runSql = async (
  sql: string,
  variables: Record<string, string>,
  stack: StackName = "single",
) => {
  if (storage === "workers") return runSqlOnD1(stack, sql, variables);
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const command =
    storage === "postgres"
      ? [...psql, ...Object.entries(variables).map(([name, value]) => `--set=${name}=${value}`)]
      : [
          "server",
          "/nodejs/bin/node",
          "--input-type=module",
          `--eval=${sqliteScript}`,
          "--",
          new URLSearchParams(variables).toString(),
        ];
  const child = execFile(
    "docker",
    composeArgs(composeFiles(stack), ["exec", "--no-TTY", ...command]),
    { env: composeEnvironment(stack) },
    (error, rows) => {
      if (error) reject(error);
      else resolve(rows.trim());
    },
  );
  // Over stdin, so psql quotes the variables itself.
  child.stdin?.end(sql);
  return promise;
};

export const collectedTelemetry = async () =>
  (
    await compose("single", ["logs", "--no-log-prefix", "--since=2m", "otel-collector"])
  ).stdout.split("\n");

/** Revokes a client's grants, as evicting them does: their tokens go with them. */
export const revokeMcpGrants = async (clientId: string) =>
  runSql("DELETE FROM grants WHERE client_id = :'client_id';", { client_id: clientId });

export const sharedEmail = "sam@example.com";
export const unverifiedEmail = "max@example.com";

const timeOf = (day: string) =>
  storage === "postgres" ? `'${day}'::timestamptz` : `unixepoch('${day}') * 1000`;

const addPeopleWithUnsureEmails = async () => {
  const emails = { shared: sharedEmail, unverified: unverifiedEmail };
  await runSql(
    `INSERT INTO users (id, name, email, email_verified) VALUES
       ('00000000-0000-4000-8000-000000000001', 'Sam First', :'shared', true),
       ('00000000-0000-4000-8000-000000000002', 'Sam Second', :'shared', true),
       ('00000000-0000-4000-8000-000000000003', 'Max', :'unverified', false)
     ON CONFLICT DO NOTHING;`,
    emails,
  );
  if (storage !== "postgres") {
    await runSql("UPDATE users SET folded_email = lower(email) WHERE folded_email IS NULL;", {});
  }
  await runSql(
    `INSERT INTO memberships (user_id, org_id, role, created_at)
     SELECT users.id, orgs.id, 'member',
       CASE users.name WHEN 'Sam Second' THEN ${timeOf("2026-03-15")} ELSE ${timeOf("2026-01-15")} END
     FROM users, orgs
     WHERE users.email IN (:'shared', :'unverified') AND orgs.slug = :'org'
     ON CONFLICT DO NOTHING;`,
    { ...emails, org: orgSlug },
  );
};

export const buildHost = async () => {
  const output = await build({
    configFile: false,
    logLevel: "warn",
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(new URL("../host/main.ts", import.meta.url)),
        formats: ["es"],
        fileName: "host",
      },
    },
  });
  const results = Array.isArray(output) ? output : [output];
  const chunk = results.flatMap((result) => ("output" in result ? result.output : []))[0];
  if (chunk?.type !== "chunk") throw new Error("Building the test host produced no chunk");
  await mkdir(stacks.single.generatedDir, { recursive: true });
  await writeFile(hostBundle, chunk.code);
};

export const startStack = async (name: StackName) => {
  const stack = stacks[name];
  await mkdir(stack.generatedDir, { recursive: true });
  const path = new URL("dex.yaml", stack.generatedDir);
  const config = await dexConfig(stack);
  const previousConfig = await readFile(path, "utf8").catch(() => undefined);
  if (config !== previousConfig) {
    await writeFile(path, config);
    // `up` doesn't restart a container when only the content of a mounted file changes.
    await compose(name, ["rm", "--stop", "--force", "dex"]);
  }
  await compose(name, ["up", "--build", "--detach", "--wait", "--remove-orphans"]);
  await compose(name, [
    "cp",
    "caddy:/data/caddy/pki/authorities/local/root.crt",
    fileURLToPath(stack.caddyRootCertificate),
  ]);
  if (name === "single") await addPeopleWithUnsureEmails();
};

const stopStack = async (name: StackName) =>
  compose(name, ["--profile", "*", "down", "--volumes"], composeFiles(name, "sqlite"));

if (import.meta.main) {
  const [command, name] = z
    .tuple([z.enum(["up", "down"]), z.enum(stackNames).optional()])
    .parse(process.argv.slice(2));
  const run = command === "up" ? startStack : stopStack;
  await Promise.all((name === undefined ? stackNames : [name]).map(async (each) => run(each)));
}
