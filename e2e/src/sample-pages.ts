import { mapConcurrently } from "@diorama-server/core/concurrency";
import {
  loadSamplePages,
  type SamplePage,
  type SampleVersion,
} from "@diorama-server/sample-pages/sample-pages";
import {
  readDataOutputSchema,
  writeDataOutputSchema,
} from "@diorama-server/server/shared/data-tools";
import {
  dioramaWithFilesSchema,
  startDraftOutputSchema,
} from "@diorama-server/server/shared/diorama-tools";
import type { Client } from "@modelcontextprotocol/client";

import { callTool } from "./mcp.ts";

const samplePages = loadSamplePages();

export const samplePage = async (slug: string) => {
  const page = (await samplePages).find((candidate) => candidate.slug === slug);
  if (page === undefined) throw new Error(`No sample page ${slug}`);
  return page;
};

export const publishSampleVersion = async (
  client: Client,
  version: SampleVersion,
  dioramaId?: string,
) => {
  const draft = await callTool(client, startDraftOutputSchema, "start_draft", {
    diorama_id: dioramaId,
  });
  await mapConcurrently(version.files, 4, async (file) => {
    const response = await fetch(new URL(file.path, draft.upload_url), {
      method: "PUT",
      headers: {
        authorization: draft.authorization,
        "content-digest": `sha-256=:${Uint8Array.fromHex(file.sha256).toBase64()}:`,
      },
      body: file.bytes,
    });
    if (response.status !== 201) {
      throw new Error(`Uploading ${file.path} failed: ${response.status} ${await response.text()}`);
    }
  });
  await mapConcurrently(version.remove, 4, async (path) => {
    const response = await fetch(new URL(path, draft.upload_url), {
      method: "DELETE",
      headers: { authorization: draft.authorization },
    });
    if (response.status !== 204) {
      throw new Error(`Removing ${path} failed: ${response.status} ${await response.text()}`);
    }
  });
  const { diorama } = await callTool(client, dioramaWithFilesSchema, "publish_draft", {
    draft_id: draft.draft_id,
  });
  return diorama;
};

export const writeSampleData = async (client: Client, dioramaId: string, page: SamplePage) =>
  mapConcurrently(page.dataAfterFirstPublish, 1, async ({ path, data }) => {
    const { document } = await callTool(client, readDataOutputSchema, "read_data", {
      diorama_id: dioramaId,
      path,
    });
    if (document !== null) return;
    await callTool(client, writeDataOutputSchema, "write_data", {
      diorama_id: dioramaId,
      writes: [{ op: "set", path, data, ifVersion: null }],
    });
  });

export const publishSampleVersions = async (
  client: Client,
  page: SamplePage,
  { published = 0, dioramaId }: { published?: number; dioramaId?: string | undefined } = {},
) => {
  let diorama: Awaited<ReturnType<typeof publishSampleVersion>> | undefined;
  for (const version of page.versions.slice(published)) {
    // oxlint-disable-next-line no-await-in-loop -- versions publish in order
    diorama = await publishSampleVersion(client, version, diorama?.id ?? dioramaId);
  }
  const id = diorama?.id ?? dioramaId;
  if (id === undefined) throw new Error(`${page.slug} has no versions to publish`);
  await writeSampleData(client, id, page);
  return diorama;
};

export const publishSample = async (client: Client, slug: string, versions = 1) => {
  const page = await samplePage(slug);
  const diorama = await publishSampleVersions(client, {
    ...page,
    versions: page.versions.slice(0, versions),
  });
  if (diorama === undefined) throw new Error(`${slug} has no versions`);
  return diorama;
};

export const publishNextSampleVersion = async (
  client: Client,
  slug: string,
  dioramaId: string,
  published: number,
) => {
  const version = (await samplePage(slug)).versions[published];
  if (version === undefined) throw new Error(`${slug} has no version ${published + 1}`);
  return publishSampleVersion(client, version, dioramaId);
};
