import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { contentTypeFor } from "@diorama-server/core/dioramas/content-types";
import { dioramaLimits } from "@diorama-server/core/dioramas/diorama-limits";
import { dioramaPathSchema, byPath, entryFile } from "@diorama-server/core/dioramas/diorama-paths";
import { readPageMetadata } from "@diorama-server/core/dioramas/page-metadata";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { documentPathSchema } from "@diorama-server/protocol/data";
import { z } from "zod";

const pagesDirectory = new URL("../pages/", import.meta.url);

const pageConfigSchema = z.strictObject({
  versions: z
    .array(
      z.strictObject({
        directory: z.string().regex(/^[\w-]+$/),
        remove: z.array(dioramaPathSchema).default([]),
      }),
    )
    .min(1)
    .default([{ directory: "site", remove: [] }]),
  data: z
    .array(z.strictObject({ path: documentPathSchema, data: z.record(z.string(), z.json()) }))
    .default([]),
});

export type SampleFile = {
  path: string;
  bytes: Uint8Array<ArrayBuffer>;
  size: number;
  sha256: string;
  contentType: string;
};

export type SampleVersion = { files: SampleFile[]; remove: string[] };

export type SamplePage = {
  slug: string;
  title: string;
  versions: SampleVersion[];
  dataAfterFirstPublish: { path: string; data: Record<string, z.core.util.JSONType> }[];
};

const readDirectory = async (directory: URL): Promise<SampleFile[]> => {
  const root = fileURLToPath(directory);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const file = join(entry.parentPath, entry.name);
        const path = dioramaPathSchema.parse(relative(root, file));
        const bytes = new Uint8Array(await readFile(file));
        return {
          path,
          bytes,
          size: bytes.byteLength,
          sha256: await sha256Hex(bytes),
          contentType: contentTypeFor(path),
        };
      }),
  );
  return byPath(files);
};

const readConfig = async (page: URL) => {
  const text = await readFile(new URL("page.json", page), "utf8").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "{}";
    throw error;
  });
  return jsonCodec(pageConfigSchema).parse(text);
};

const titleOfEachVersion = (slug: string, versions: SampleVersion[]) => {
  const current = new Map<string, SampleFile>();
  const titles = versions.map((version, index) => {
    for (const path of version.remove) current.delete(path);
    for (const file of version.files) current.set(file.path, file);
    const files = [...current.values()];
    if (files.length > dioramaLimits.maxFiles) throw new Error(`${slug} has too many files`);
    for (const file of files) {
      if (file.bytes.byteLength > dioramaLimits.maxFileBytes) {
        throw new Error(`${slug}/${file.path} is too large`);
      }
    }
    const entry = current.get(entryFile);
    if (entry === undefined) throw new Error(`${slug} version ${index + 1} has no ${entryFile}`);
    const html = new TextDecoder().decode(entry.bytes);
    if (!/^\s*<!doctype html>/i.test(html)) {
      throw new Error(`${slug} version ${index + 1} doesn't start with a doctype`);
    }
    const { metadata, warnings } = readPageMetadata(html, files);
    if (warnings.length > 0 || metadata.title === undefined || metadata.description === undefined) {
      throw new Error(
        `${slug} version ${index + 1} needs a title and description: ${warnings.join(" ")}`,
      );
    }
    return metadata.title;
  });
  const [title] = titles;
  if (title === undefined || titles.some((other) => other !== title)) {
    throw new Error(`${slug}'s versions must all have the same title`);
  }
  return title;
};

export const loadSamplePages = async (): Promise<SamplePage[]> => {
  const slugs = (await readdir(pagesDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
  const pages = await Promise.all(
    slugs.map(async (slug) => {
      const page = new URL(`${slug}/`, pagesDirectory);
      const config = await readConfig(page);
      const versions = await Promise.all(
        config.versions.map(async ({ directory, remove }) => ({
          files: await readDirectory(new URL(`${directory}/`, page)),
          remove,
        })),
      );
      return {
        slug,
        title: titleOfEachVersion(slug, versions),
        versions,
        dataAfterFirstPublish: config.data,
      };
    }),
  );
  const titles = new Set<string>();
  for (const { title } of pages) {
    if (titles.has(title)) throw new Error(`Two sample pages are titled "${title}"`);
    titles.add(title);
  }
  return pages;
};
