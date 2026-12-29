import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

import { mapConcurrently } from "@diorama-server/core/concurrency";
import { requireLocalUrl } from "@diorama-server/sample-pages/local-server";
import { loadSamplePages, type SamplePage } from "@diorama-server/sample-pages/sample-pages";
import { listDioramasOutputSchema } from "@diorama-server/server/shared/diorama-tools";
import type { Client } from "@modelcontextprotocol/client";
import { chromium } from "@playwright/test";

import { callTool, connectMcp, type McpTarget } from "./mcp.ts";
import { publishSampleVersions } from "./sample-pages.ts";
import { signInAtIdentityProvider } from "./sign-in.ts";

const findByTitle = async (client: Client, title: string, archived: boolean) => {
  const { dioramas } = await callTool(client, listDioramasOutputSchema, "list_dioramas", {
    query: title,
    archived,
    limit: 100,
  });
  return dioramas.find((diorama) => diorama.title === title);
};

const publishMissingVersions = async (client: Client, page: SamplePage) => {
  const current = await findByTitle(client, page.title, false);
  if (current === undefined && (await findByTitle(client, page.title, true)) !== undefined) {
    return "archived";
  }
  const published = current?.current_version.number ?? 0;
  await publishSampleVersions(client, page, { published, dioramaId: current?.id });
  return published >= page.versions.length ? "kept" : "published";
};

const seed = async (target: McpTarget, login: string) => {
  const pages = await loadSamplePages();
  const browser = await chromium.launch();
  try {
    const { client } = await connectMcp(browser, login, { target });
    await mapConcurrently(pages, 1, async (page) => {
      console.log(`${(await publishMissingVersions(client, page)).padEnd(10)}${page.title}`);
    });
    await client.close();
  } finally {
    await browser.close();
  }
};

const composeFile = fileURLToPath(new URL("../../compose.yaml", import.meta.url));

/** With a tunnel, the dev stack answers only at its public URL. */
const devStackUrl = async () => {
  const printUrl = ["exec", "--no-TTY", "server", "printenv", "APP_URL"];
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
      issuer: { type: "string", default: "https://localhost:5556/dex" },
      login: { type: "string", default: "alice@example.com" },
      ca: {
        type: "string",
        default: new URL("../../dev/certs/rootCA.pem", import.meta.url).pathname,
      },
    },
  });
  const appUrl =
    values.url === undefined ? await devStackUrl() : requireLocalUrl(values.url, "server URL");
  const issuerUrl = requireLocalUrl(values.issuer, "identity provider URL");
  const target: McpTarget = {
    mcpUrl: new URL("/mcp", appUrl),
    caCertificate: pathToFileURL(resolve(values.ca)),
    signIn: async (page, login) => signInAtIdentityProvider(page, login, issuerUrl),
  };
  await access(values.ca).catch(() => {
    throw new Error(`No CA certificate at ${values.ca}: run mise run setup, or pass --ca`);
  });
  await seed(target, values.login);
}
