import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  dioramaWithFilesSchema,
  startDraftOutputSchema,
} from "@diorama-server/server/shared/diorama-tools";

import { alice, expect, test } from "../../src/fixtures.ts";
import { callTool } from "../../src/mcp.ts";
import { caddyRootCertificate } from "../../src/stack.ts";

test("agents publish with start_draft's own curl commands", async ({ mcp }) => {
  const client = await mcp(alice);
  const workDir = await mkdtemp(join(tmpdir(), "diorama-draft-"));
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(async () => rm(workDir, { recursive: true }));
  const logo = new Uint8Array(300_000).map((_, index) => index % 253);
  const files = new Map<string, string | Uint8Array>([
    ["index.html", '<title>Uploaded</title><link rel="stylesheet" href="css/site.css">'],
    ["css/site.css", "p{color:red}"],
    ["css/old.css", "p{}"],
    ["img/logo.png", logo],
  ]);
  await Promise.all(
    [...files].map(async ([path, content]) => {
      const file = join(workDir, "site", path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    }),
  );
  // As an agent's shell would, trusting the stack's certificates.
  const trustStack = `export CURL_CA_BUNDLE='${fileURLToPath(caddyRootCertificate)}';`;
  const run = async (command: string) =>
    promisify(execFile)("sh", ["-c", `${trustStack} ${command}`], { cwd: workDir });

  const draft = await callTool(client, startDraftOutputSchema, "start_draft", {});
  await run(draft.examples.upload);
  await run(draft.examples.upload_directory);
  const tampered = draft.examples.upload.replace(
    '-T "./site/$p"',
    "--data-binary 'tampered' -X PUT",
  );
  await expect(run(tampered)).rejects.toMatchObject({
    stdout: expect.stringContaining("doesn't match its SHA-256"),
  });

  await run(draft.examples.delete);

  const published = await callTool(client, dioramaWithFilesSchema, "publish_draft", {
    draft_id: draft.draft_id,
  });
  expect(Object.fromEntries(published.files.map((file) => [file.path, file.size]))).toStrictEqual({
    "css/site.css": 12,
    "img/logo.png": logo.byteLength,
    "index.html": 66,
  });
});
