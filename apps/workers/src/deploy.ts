import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { hostedProviders } from "@diorama-server/core/config/hosted-providers";
import { secretListSchema } from "@diorama-server/core/crypto/keys";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { z } from "zod";

import { providerSecretName, readDeployment } from "./deployment.ts";
import { migrationsDirectory, migrationsPattern, type WorkerName, workerName } from "./workers.ts";

const [file, withSecrets] = z
  .tuple(
    [z.string(), z.literal("--with-secrets").optional()],
    "Usage: pnpm run deploy <deployment.json> [--with-secrets]",
  )
  .parse(process.argv.slice(2));
const deployment = await readDeployment(file);
const provider = providerSecretName(deployment);
const { SERVER_SECRET, CONTENT_SECRET, OIDC_CLIENT_SECRET, HOSTED_PROVIDER_CONFIG, ...env } =
  process.env;

const commitSha = execFileSync(
  "git",
  ["describe", "--always", "--exclude=*", "--abbrev=40", "--dirty"],
  { cwd: import.meta.dirname, encoding: "utf8" },
).trim();

const writeSecrets = (directory: string) => {
  const { SERVER_SECRET: server, CONTENT_SECRET: content } = z
    .object({
      SERVER_SECRET: secretListSchema("SERVER_SECRET"),
      CONTENT_SECRET: secretListSchema("CONTENT_SECRET"),
    })
    .parse({ SERVER_SECRET, CONTENT_SECRET });
  if (server.some((value) => content.includes(value))) {
    throw new Error("SERVER_SECRET and CONTENT_SECRET must be independent");
  }
  const credentials =
    provider === "HOSTED_PROVIDER_CONFIG" ? HOSTED_PROVIDER_CONFIG : OIDC_CLIENT_SECRET;
  if (!credentials?.trim()) throw new Error(`Missing ${provider}`);
  if (provider === "HOSTED_PROVIDER_CONFIG") {
    const parsed = hostedProviders.safeParse(credentials);
    if (!parsed.success || parsed.data.some(({ replacementUrl }) => replacementUrl !== undefined)) {
      throw new Error("Invalid HOSTED_PROVIDER_CONFIG for production");
    }
  }

  const codec = jsonCodec(z.record(z.string(), z.string()));
  const write = (name: WorkerName, values: Record<string, string>) => {
    const filePath = path.join(directory, `${name}.json`);
    writeFileSync(filePath, codec.encode(values), { mode: 0o600, flag: "wx" });
    return filePath;
  };
  return {
    app: write("app", { SERVER_SECRET: server.join(","), [provider]: credentials }),
    content: write("content", { CONTENT_SECRET: content.join(",") }),
  };
};

const interruption = new AbortController();
const interrupt = (signal: NodeJS.Signals) => {
  interruption.abort(new Error(`Interrupted by ${signal}`));
};

const cf = async (...args: string[]) => {
  interruption.signal.throwIfAborted();
  const child = spawn("cf", args, {
    stdio: "inherit",
    env: { ...env, DIORAMA_DEPLOYMENT: path.resolve(file), COMMIT_SHA: commitSha },
    signal: interruption.signal,
  });
  const [exitCode] = z.tuple([z.int().nullable()], z.unknown()).parse(await once(child, "close"));
  if (exitCode !== 0) throw new Error(`cf ${args.join(" ")} ended with ${exitCode}`);
};

{
  // Without handlers, a signal ends Node before `using` deletes the secrets.
  using handlers = new DisposableStack();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, interrupt);
    handlers.defer(() => process.off(signal, interrupt));
  }
  using directory = withSecrets
    ? mkdtempDisposableSync(path.join(tmpdir(), "diorama-"))
    : undefined;
  const secretFiles: Partial<Record<WorkerName, string>> = directory
    ? writeSecrets(directory.path)
    : {};
  await cf(
    "d1",
    "migrations",
    "apply",
    deployment.databaseId,
    "--mode",
    "storage",
    "--dir",
    migrationsDirectory,
    "--pattern",
    migrationsPattern,
  );
  // Both public Workers bind to the storage Worker's Durable Objects.
  for (const name of workerName.options) {
    const secretFile = secretFiles[name];
    // oxlint-disable-next-line no-await-in-loop -- storage must be live before the others
    await cf(
      "deploy",
      "--mode",
      name,
      "--no-provision",
      ...(secretFile === undefined ? [] : ["--secrets-file", secretFile]),
    );
  }
}

process.stdout.write(
  `Deployed ${deployment.appUrl}\nA new domain can take a few minutes to work. Then sign in and open a diorama.\n`,
);
