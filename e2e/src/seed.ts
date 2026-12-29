import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

import { mapConcurrently } from "@diorama-server/core/concurrency";
import { writtenAndRemoved } from "@diorama-server/core/dioramas/version-files";
import { requireLocalUrl } from "@diorama-server/sample-pages/local-server";
import { loadSamplePages, type SamplePage } from "@diorama-server/sample-pages/sample-pages";
import {
  downloadDioramaOutputSchema,
  listDioramasOutputSchema,
} from "@diorama-server/server/shared/diorama-tools";
import type { Client } from "@modelcontextprotocol/client";
import { chromium } from "@playwright/test";

import { signInWithGoogle } from "./hosted.ts";
import { callTool, connectMcp, type McpTarget } from "./mcp.ts";
import { publishSampleVersion, publishSampleVersions, writeSampleData } from "./sample-pages.ts";
import { signIn } from "./sign-in.ts";

const findOldestOwnByTitle = async (client: Client, title: string, archived: boolean) => {
  const { dioramas } = await callTool(client, listDioramasOutputSchema, "list_dioramas", {
    query: title,
    scope: "owned",
    archived,
    limit: 100,
  });
  // A duplicate keeps its original's title. Ids sort by the time they were created.
  return dioramas
    .filter((diorama) => diorama.title === title)
    .toSorted((a, b) => (a.id < b.id ? -1 : 1))
    .at(0);
};

const publishChangedFiles = async (client: Client, page: SamplePage, dioramaId: string) => {
  const { files } = await callTool(client, downloadDioramaOutputSchema, "download_diorama", {
    diorama_id: dioramaId,
  });
  const { changedPaths, removedPaths } = writtenAndRemoved(files, page.currentFiles);
  if (changedPaths.length === 0 && removedPaths.length === 0) return "kept";
  await publishSampleVersion(
    client,
    {
      files: page.currentFiles.filter(({ path }) => changedPaths.includes(path)),
      remove: removedPaths,
    },
    dioramaId,
  );
  return "updated";
};

const publishSeed = async (client: Client, page: SamplePage) => {
  const current = await findOldestOwnByTitle(client, page.title, false);
  if (
    current === undefined &&
    (await findOldestOwnByTitle(client, page.title, true)) !== undefined
  ) {
    return "archived";
  }
  if (current === undefined) {
    await publishSampleVersions(client, page);
    return "published";
  }
  await writeSampleData(client, current.id, page);
  return publishChangedFiles(client, page, current.id);
};

const seed = async (target: McpTarget, login: string) => {
  const pages = await loadSamplePages();
  const browser = await chromium.launch();
  try {
    const { client } = await connectMcp(browser, login, { target });
    await mapConcurrently(pages, 1, async (page) => {
      console.log(`${(await publishSeed(client, page)).padEnd(10)}${page.title}`);
    });
    await client.close();
  } finally {
    await browser.close();
  }
};

const composeFile = fileURLToPath(new URL("../../compose.yaml", import.meta.url));

/** With a tunnel, the single-org server answers only at its public URL. */
const devStackUrl = async (service: "server" | "server-hosted") => {
  const printUrl = ["exec", "--no-TTY", service, "printenv", "APP_URL"];
  const { stdout } = await promisify(execFile)("docker", [
    "compose",
    "--file",
    composeFile,
    ...printUrl,
  ]).catch((cause: unknown) => {
    throw new Error("The dev stack isn't running: start it with pnpm dev, or pass --url", {
      cause,
    });
  });
  return new URL(stdout.trim());
};

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      url: { type: "string" },
      hosted: { type: "boolean", default: false },
      issuer: { type: "string", default: "http://dex.localhost:5556/dex" },
      login: { type: "string", default: "alice@example.com" },
      ca: {
        type: "string",
        default: new URL("../../dev/certs/rootCA.pem", import.meta.url).pathname,
      },
    },
  });
  const appUrl =
    values.url === undefined
      ? await devStackUrl(values.hosted ? "server-hosted" : "server")
      : requireLocalUrl(values.url, "server URL");
  const issuerUrl = requireLocalUrl(values.issuer, "identity provider URL");
  const target: McpTarget = {
    mcpUrl: new URL("/mcp", appUrl),
    caCertificate: pathToFileURL(resolve(values.ca)),
    signIn: async (page, login) =>
      (values.hosted ? signInWithGoogle : signIn)(page, login, issuerUrl),
  };
  await access(values.ca).catch(() => {
    throw new Error(`No CA certificate at ${values.ca}: run mise run setup, or pass --ca`);
  });
  await seed(target, values.login);
}
