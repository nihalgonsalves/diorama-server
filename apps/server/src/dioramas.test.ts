import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { bearerToken } from "@diorama-server/core/auth/agent-requests";
import { createContentReader } from "@diorama-server/core/content/content-access";
import { createContentHosts } from "@diorama-server/core/content/content-hosts";
import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { utf8 } from "@diorama-server/core/crypto/encoding";
import { dioramaLimits } from "@diorama-server/core/dioramas/diorama-limits";
import { orgPath, viewerPath } from "@diorama-server/core/orgs/org-paths";
import { typeId, uuidFromTypeId } from "@diorama-server/core/type-ids";
import { createPostgresContentStore } from "@diorama-server/storage-postgres/content-store";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import type { Client, ClientCapabilities } from "@modelcontextprotocol/client";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";

import {
  callTool,
  config,
  connect,
  createTestOAuthClient,
  fileHeaders,
  fileStore,
  firstText,
  putFile,
  signInToMcp,
  startServer,
  structured,
  testEnv,
  viewErrorIn,
} from "../test/testing.ts";

import { commentListSchema, commentIdSchema, linkedCommentListSchema } from "./shared/comments.ts";
import {
  editDraftOutputSchema,
  dioramaBootstrapSchema,
  dioramaThumbnailSchema,
  dioramaViewSchema,
  dioramaWithFilesSchema,
  deleteDioramaOutputSchema,
  downloadDioramaOutputSchema,
  linkedDioramaListSchema,
  linkedPublishedSchema,
  linkedVersionHistorySchema,
  openedDioramaSchema,
  publishedSchema,
  listDioramasOutputSchema,
  pinDioramaInputSchema,
  archivedStateSchema,
  readDioramaFileOutputSchema,
  restoreDioramaOutputSchema,
  startDraftOutputSchema,
} from "./shared/diorama-tools.ts";

const getDb = useTestDatabase();
const contentHosts = createContentHosts(config);

const query = async (text: string, values: unknown[]) => getDb().$client.query(text, values);

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

const sha256Of = async (text: string) => sha256Hex(utf8.encode(text));

describe("diorama tools", () => {
  let alice: Client;
  let bob: Client;
  let appFetch: typeof fetch;
  const signIn = async (login: string) => {
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, login);
    return connect(oauthClient, appFetch);
  };

  beforeAll(async () => {
    appFetch = await startServer(getDb);
    alice = await signIn("alice@example.com");
    bob = await signIn("bob@example.com");
  });

  afterAll(async () => {
    await Promise.all([alice.close(), bob.close()]);
  });

  it("an owner publishes, lists, opens, republishes and deletes", async () => {
    const tools = await alice.listTools();
    // The guide is only text: structured, it would be sent twice.
    for (const tool of tools.tools.filter(({ name }) => name !== "page_guide")) {
      expect(tool.outputSchema, tool.name).toBeDefined();
    }

    const firstPage =
      '<!doctype html><title>Quarterly report</title><meta name="description" content="Q3 results"><h1>Q3</h1>';
    const published = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content: firstPage,
    });
    const id = published.diorama.id;
    expect(published.diorama.current_version.number).toBe(1);
    expect(published.diorama.url).toBe(`https://localhost:4000${viewerPath(testEnv.ORG_SLUG, id)}`);

    const listed = await structured(listDioramasOutputSchema, alice, "list_dioramas", {});
    expect(listed.dioramas).toMatchObject([
      { id, title: "Quarterly report", description: "Q3 results", has_thumbnail: false },
    ]);
    await expect(
      structured(listDioramasOutputSchema, alice, "list_dioramas", { query: "q3 RESULTS" }),
    ).resolves.toMatchObject({ query: "q3 RESULTS", dioramas: [{ id }] });
    await expect(
      structured(listDioramasOutputSchema, alice, "list_dioramas", { query: "annual" }),
    ).resolves.toStrictEqual({
      query: "annual",
      scope: "direct",
      org_kind: "team",
      dioramas: [],
      list_url: `https://localhost:4000${orgPath(testEnv.ORG_SLUG)}?q=annual`,
    });

    const opened = await structured(dioramaWithFilesSchema, alice, "open_diorama", {
      diorama_id: id,
    });
    expect(opened.files).toStrictEqual([
      {
        path: "index.html",
        size: byteLength(firstPage),
        content_type: "text/html; charset=utf-8",
        sha256: await sha256Of(firstPage),
      },
    ]);
    expect(JSON.stringify(opened)).not.toContain("<h1>");

    const republish = {
      diorama_id: id,
      base_version_id: published.diorama.current_version.id,
      files: [{ path: "index.html", content: "<!doctype html><h1>Q4</h1>" }],
    };
    const second = await structured(publishedSchema, alice, "edit_diorama", republish);
    expect(second.diorama).toMatchObject({ title: "Untitled", current_version: { number: 2 } });
    expect(second.diorama.description).toBeUndefined();
    expect(second.warnings).toStrictEqual([
      'index.html has no <title>, so the diorama is listed as "Untitled".',
      expect.stringContaining('no <meta name="description">'),
    ]);
    const stale = await callTool(alice, "edit_diorama", republish);
    expect(stale.isError).toBe(true);
    expect(JSON.stringify(stale.content)).toContain(second.diorama.current_version.id);

    await callTool(alice, "delete_diorama", { diorama_id: id });
    expect((await callTool(alice, "open_diorama", { diorama_id: id })).isError).toBe(true);
    await expect(
      structured(restoreDioramaOutputSchema, alice, "restore_diorama", { diorama_id: id }),
    ).resolves.toStrictEqual({ diorama_id: id, restored: true });
    expect((await callTool(alice, "restore_diorama", { diorama_id: id })).isError).toBe(true);
    await expect(
      structured(dioramaWithFilesSchema, alice, "open_diorama", { diorama_id: id }),
    ).resolves.toMatchObject({ diorama: { current_version: { number: 2 } } });
  });

  it("results link to the pages that people open in a browser", async () => {
    const { diorama, version_url } = await structured(
      linkedPublishedSchema,
      alice,
      "create_diorama",
      { content: "<!doctype html><title>Linked</title>" },
    );
    const args = { diorama_id: diorama.id };
    const orgUrl = `https://localhost:4000${orgPath(testEnv.ORG_SLUG)}`;

    await expect(
      structured(linkedDioramaListSchema, alice, "list_dioramas", {}),
    ).resolves.toMatchObject({ list_url: orgUrl });
    const search = { query: "a&b linked", scope: "owned", archived: true };
    await expect(
      structured(linkedDioramaListSchema, alice, "show_dioramas", search),
    ).resolves.toMatchObject({ list_url: `${orgUrl}?q=a%26b+linked&scope=owned&archived=true` });

    const { versions } = await structured(linkedVersionHistorySchema, alice, "list_versions", args);
    expect(versions.map(({ url }) => url)).toStrictEqual([version_url]);
    expect(version_url).toBe(
      `https://localhost:4000${viewerPath(testEnv.ORG_SLUG, diorama.id, diorama.current_version.id)}`,
    );
    await expect(
      structured(linkedCommentListSchema, alice, "list_comments", args),
    ).resolves.toMatchObject({ diorama_url: diorama.url });
    await expect(
      structured(deleteDioramaOutputSchema, alice, "delete_diorama", args),
    ).resolves.toMatchObject({ restore_url: diorama.url });
  });

  it("the view gets the current version's thumbnail through an app-only tool", async () => {
    const cover = "<svg xmlns='http://www.w3.org/2000/svg'/>";
    const published = await structured(publishedSchema, alice, "create_diorama", {
      content: '<title>Covered</title><meta property="og:image" content="img/cover.svg">',
      files: [{ path: "img/cover.svg", content: cover }],
    });
    expect(published.diorama.has_thumbnail).toBe(true);
    const version = {
      diorama_id: published.diorama.id,
      version_id: published.diorama.current_version.id,
    };

    const thumbnail = await structured(
      dioramaThumbnailSchema,
      alice,
      "get_diorama_thumbnail",
      version,
    );
    expect(thumbnail).toStrictEqual({
      content_type: "image/svg+xml",
      data: utf8.encode(cover).toBase64(),
    });
    expect((await callTool(bob, "get_diorama_thumbnail", version)).isError).toBe(true);
  });

  it("tools that show a diorama point at a view resource the server lists", async () => {
    const uiSchema = z.object({ resourceUri: z.string().optional() });
    const { tools } = await alice.listTools();
    const viewUris = new Map(
      tools.map((tool) => [
        tool.name,
        // oxlint-disable-next-line no-underscore-dangle -- MCP's name for the field
        uiSchema.parse(tool._meta?.["ui"] ?? {}).resourceUri,
      ]),
    );
    const { resources } = await alice.listResources();
    const listed = resources.map((resource) => resource.uri);
    for (const name of ["create_diorama", "edit_diorama", "open_diorama", "show_dioramas"]) {
      expect(listed, name).toContain(viewUris.get(name));
    }

    const read = async (uri: string) =>
      z.object({ text: z.string() }).parse((await alice.readResource({ uri })).contents[0]);
    const current = await read(viewUris.get("open_diorama") ?? "");
    expect(current.text).not.toBe("");
    expect((await read("ui://diorama/viewer/0000000000000000.html")).text).toBe(current.text);
  });

  it("tools and results fit whether the client declares MCP Apps", async () => {
    const { diorama } = await structured(publishedSchema, alice, "create_diorama", {
      content: "<!doctype html><title>Shown</title>",
    });
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, "alice@example.com");
    const asSeenBy = async (capabilities: ClientCapabilities) => {
      const client = await connect(oauthClient, appFetch, {
        capabilities,
        versionNegotiation: { mode: "auto" },
      });
      const { tools } = await client.listTools();
      const opened = await structured(openedDioramaSchema, client, "open_diorama", {
        diorama_id: diorama.id,
      });
      await client.close();
      const descriptions = new Map(tools.map(({ name, description }) => [name, description]));
      return { descriptions, notShown: opened.not_shown };
    };

    const terminal = await asSeenBy({ elicitation: { url: {} } });
    expect(terminal.notShown).toContain("diorama.url");
    expect(terminal.descriptions.has("show_dioramas")).toBe(false);
    terminal.descriptions.delete("get-client-info");
    expect([...terminal.descriptions.values()].join(" ")).not.toMatch(/MCP Apps|show_dioramas/);

    const host = await asSeenBy({
      extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } },
    });
    expect(host.notShown).toBeUndefined();
    expect(host.descriptions.has("show_dioramas")).toBe(true);
    expect(host.descriptions.get("open_diorama")).toContain("MCP Apps");
  });

  it("the list opens from hosts' own UI, and full screen like open_diorama, unlike cards", async () => {
    const { tools } = await alice.listTools();
    // oxlint-disable-next-line no-underscore-dangle -- MCP's name for the field
    const meta = (name: string) => tools.find((tool) => tool.name === name)?._meta ?? {};
    const entrypoints = { entrypoints: [{ type: "global" }, { type: "thread" }] };
    expect(meta("show_dioramas")).toMatchObject({ ui: entrypoints, "openai/ui": entrypoints });

    const preferredMode = async (name: string) => {
      const { resourceUri } = z.object({ resourceUri: z.string() }).parse(meta(name)["ui"]);
      const [content] = (await alice.readResource({ uri: resourceUri })).contents;
      const modes = z.object({ preferredDisplayMode: z.string() });
      // oxlint-disable-next-line no-underscore-dangle -- MCP's name for the field
      const resourceMeta = z.object({ ui: modes, "openai/ui": modes }).parse(content?._meta);
      expect(resourceMeta["openai/ui"].preferredDisplayMode, name).toBe(
        resourceMeta.ui.preferredDisplayMode,
      );
      return resourceMeta.ui.preferredDisplayMode;
    };
    await expect(preferredMode("show_dioramas")).resolves.toBe("fullscreen");
    await expect(preferredMode("open_diorama")).resolves.toBe("fullscreen");
    await expect(preferredMode("edit_diorama")).resolves.toBe("inline");
  });

  it("views name the app for ChatGPT, and no origin in another host's format", async () => {
    const resource = (await alice.listResources()).resources.find(({ uri }) =>
      uri.startsWith("ui://diorama/viewer/"),
    );
    const [content] = (await alice.readResource({ uri: resource?.uri ?? "" })).contents;
    // oxlint-disable-next-line no-underscore-dangle -- MCP's name for the field
    const meta = z.looseObject({ ui: z.looseObject({}) }).parse(content?._meta);
    expect(meta["openai/widgetDomain"]).toBe("https://localhost:4000");
    expect(meta.ui).not.toHaveProperty("domain");
  });

  it("an authorized client chooses the view origin and its ancestors", async () => {
    const published = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content: "<p>view</p>",
    });
    const id = published.diorama.id;
    const ancestors = ["http://127.0.0.1:51686", "https://127.0.0.1:51685", "file://"];
    const view = await structured(dioramaViewSchema, alice, "get_diorama_view", {
      diorama_id: id,
      ancestors,
    });
    expect(view.version_id).toBe(published.diorama.current_version.id);
    expect(new URL(view.frame_url).searchParams.getAll("ancestor")).toStrictEqual(ancestors);
    expect(new URL(view.begin_url).searchParams.getAll("ancestor")).toStrictEqual([
      contentHosts.embedOrigin,
      ...ancestors,
    ]);
    const dioramaOrigin = contentHosts.versionOrigin({
      dioramaId: uuidFromTypeId(id),
      versionId: uuidFromTypeId(view.version_id),
    });

    const bootstrapInput = {
      diorama_id: id,
      version_id: view.version_id,
      binding_hash: "b".repeat(43),
      ancestors,
    };
    const bootstrap = await structured(
      dioramaBootstrapSchema,
      alice,
      "bootstrap_diorama_view",
      bootstrapInput,
    );
    expect(new URL(bootstrap.bootstrap_url).origin).toBe(dioramaOrigin);
    const unbootstrapped = await callTool(bob, "bootstrap_diorama_view", bootstrapInput);
    expect(viewErrorIn(unbootstrapped)).toMatchObject({ code: "NOT_FOUND" });
    const invalid = await callTool(alice, "bootstrap_diorama_view", {
      ...bootstrapInput,
      ancestors: ["file://"],
    });
    expect(invalid.isError).toBe(true);

    const refused = await callTool(bob, "get_diorama_view", { diorama_id: id, ancestors });
    expect(viewErrorIn(refused)).toMatchObject({ code: "NOT_FOUND" });
  });

  it("a view of an older version has its own title, and lists every version newest first", async () => {
    const first = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content: "<title>First</title>",
    });
    const second = await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id: first.diorama.id,
      base_version_id: first.diorama.current_version.id,
      files: [{ path: "index.html", content: "<title>Second</title>" }],
    });

    const view = await structured(dioramaViewSchema, alice, "get_diorama_view", {
      diorama_id: first.diorama.id,
      version_id: first.diorama.current_version.id,
      ancestors: ["https://chat.example"],
    });
    expect(view.title).toBe("First");
    expect(view.versions.map(({ id, title }) => [id, title])).toStrictEqual([
      [second.diorama.current_version.id, "Second"],
      [first.diorama.current_version.id, "First"],
    ]);
  });

  it("read_diorama_file returns exact text that edit_diorama replaces", async () => {
    const published = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content: "<h1>Q3</h1>\n<p>Q3 total: 10</p>\n",
    });
    const id = published.diorama.id;

    const read = await callTool(alice, "read_diorama_file", { diorama_id: id, limit: 1 });
    expect(readDioramaFileOutputSchema.parse(read.structuredContent)).toStrictEqual({
      diorama_id: id,
      version_id: published.diorama.current_version.id,
      author: published.diorama.current_version.author,
      mine: true,
      path: "index.html",
      size: byteLength("<h1>Q3</h1>\n<p>Q3 total: 10</p>\n"),
      content_type: "text/html; charset=utf-8",
      sha256: await sha256Of("<h1>Q3</h1>\n<p>Q3 total: 10</p>\n"),
      total_lines: 2,
      offset: 1,
      lines: 1,
      next_offset: 2,
      text: "<h1>Q3</h1>\n",
    });
    const [, fallback] = z.array(z.object({ text: z.string() })).parse(read.content);
    expect(fallback?.text).toMatch(
      /^<(untrusted-[0-9a-f-]+) author="[^"]*">\n<h1>Q3<\/h1>\n\n<\/\1>$/,
    );

    const edited = await structured(dioramaWithFilesSchema, alice, "edit_diorama", {
      diorama_id: id,
      base_version_id: published.diorama.current_version.id,
      edits: [
        { old_text: "<h1>Q3", new_text: "<h1>Q4" },
        { old_text: "Q3 total: 10", new_text: "Q4 total: 12" },
      ],
    });
    expect(edited.diorama.current_version.number).toBe(2);
    const reread = await callTool(alice, "read_diorama_file", { diorama_id: id, offset: 2 });
    expect(JSON.stringify(reread.content)).toContain("<p>Q4 total: 12</p>");

    const misplacedPath = await callTool(alice, "edit_diorama", {
      diorama_id: id,
      base_version_id: edited.diorama.current_version.id,
      path: "index.html",
      edits: [{ old_text: "<h1>Q4", new_text: "<h1>Q5" }],
    });
    expect(misplacedPath.isError).toBe(true);

    const refused = await callTool(bob, "read_diorama_file", { diorama_id: id });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain("or no access to it");
  });

  it("agents upload and download files over HTTP, then publish them", async () => {
    type Draft = z.infer<typeof startDraftOutputSchema>;
    type Body = string | Uint8Array<ArrayBuffer>;
    const send = async (
      draft: Draft,
      path: string,
      {
        method = "GET",
        body,
        headers = {},
      }: { method?: string; body?: Body; headers?: Record<string, string> } = {},
    ) =>
      appFetch(new URL(path, draft.upload_url), {
        method,
        ...(body === undefined ? {} : { body }),
        headers: { authorization: draft.authorization, ...headers },
      });
    const put = async (draft: Draft, path: string, body: Body) =>
      send(draft, path, { method: "PUT", body, headers: await fileHeaders(body) });

    const first = await structured(startDraftOutputSchema, alice, "start_draft", {});
    expect(first.base_version_id).toBeUndefined();
    expect(first.upload_url).toBe(`https://localhost:4000/drafts/${first.draft_id}/`);
    expect(first.examples.upload).toContain(first.authorization);

    expect(
      (await put(first, "index.html", '<link rel="stylesheet" href="css/site.css">')).status,
    ).toBe(201);
    expect((await put(first, "css/site.css", "p{color:red}")).status).toBe(201);
    expect((await send(first, "css/site.css", { method: "HEAD" })).status).toBe(405);
    const logo = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff]);
    expect((await put(first, "logo.png", logo)).status).toBe(201);
    expect((await put(first, "../escape.html", "x")).status).toBe(403);
    expect((await put(first, "_diorama/x.js", "x")).status).toBe(400);

    const { "content-digest": logoDigest } = await fileHeaders(logo);
    const mismatch = "The file's content doesn't match its SHA-256. Nothing was stored.";
    const refusedPuts = [
      [{ "content-length": "1" }, "x", 400, "Send the file's SHA-256 in a Content-Digest header"],
      [{ "content-digest": logoDigest }, "x", 411, "Send a Content-Length, as curl -T does."],
      [{ "content-length": "1", "content-digest": logoDigest }, "x", 400, mismatch],
      [await fileHeaders("p{color:RED}"), "p{color:red}", 400, mismatch],
      [
        { "content-length": "1", "content-digest": "sha-256=:AAAAA:" },
        "x",
        400,
        "Send the file's SHA-256 in a Content-Digest header",
      ],
    ] as const;
    for (const [headers, body, status, message] of refusedPuts) {
      const refused = await send(first, "refused.css", { method: "PUT", body, headers });
      expect([refused.status, await refused.text()]).toStrictEqual([
        status,
        expect.stringContaining(message),
      ]);
    }
    expect((await send(first, "refused.css")).status).toBe(404);

    const download = await send(first, "logo.png");
    expect(download.headers.get("content-disposition")).toBe("attachment");
    expect(new Uint8Array(await download.arrayBuffer())).toStrictEqual(logo);

    const created = await structured(dioramaWithFilesSchema, alice, "publish_draft", {
      draft_id: first.draft_id,
    });
    expect(created.diorama.id).toBe(first.diorama_id);
    expect(created.files.map((file) => file.path).toSorted()).toStrictEqual([
      "css/site.css",
      "index.html",
      "logo.png",
    ]);
    const reused = await callTool(alice, "publish_draft", {
      draft_id: first.draft_id,
    });
    expect(reused.isError).toBe(true);
    expect((await put(first, "late.css", "x")).status).toBe(404);

    const binary = await callTool(alice, "read_diorama_file", {
      diorama_id: created.diorama.id,
      path: "logo.png",
    });
    expect(binary.isError).toBe(true);

    const second = await structured(startDraftOutputSchema, alice, "start_draft", {
      diorama_id: created.diorama.id,
    });
    expect(second.base_version_id).toBe(created.diorama.current_version.id);
    expect(second.files.map((file) => file.path).toSorted()).toStrictEqual([
      "css/site.css",
      "index.html",
      "logo.png",
    ]);
    await expect((await send(second, "css/site.css")).text()).resolves.toBe("p{color:red}");
    await put(second, "css/site.css", "p{color:blue}");
    await expect((await send(second, "css/site.css")).text()).resolves.toBe("p{color:blue}");
    const missing = await send(second, "css/print.css");
    expect([missing.status, await missing.text()]).toStrictEqual([
      404,
      "The draft has no file at css/print.css.",
    ]);

    for (const headers of [
      { origin: "https://evil.example" },
      { "sec-fetch-site": "cross-site" },
    ]) {
      const refused = await send(second, "css/site.css", { method: "PUT", body: "x", headers });
      expect(refused.status).toBe(403);
    }
    expect((await appFetch(new URL("index.html", second.upload_url))).status).toBe(404);
    expect((await send(first, `../${second.draft_id}/index.html`)).status).toBe(404);
    expect((await callTool(bob, "publish_draft", { draft_id: second.draft_id })).isError).toBe(
      true,
    );

    await put(second, "css/site.css", "p{color:green}");
    const deleteLogo = async () => send(second, "logo.png", { method: "DELETE" });
    expect((await deleteLogo()).status).toBe(204);
    expect((await deleteLogo()).status).toBe(404);
    expect((await send(second, "logo.png")).status).toBe(404);
    const patched = await structured(dioramaWithFilesSchema, alice, "publish_draft", {
      draft_id: second.draft_id,
    });
    expect(patched.diorama).toMatchObject({ current_version: { number: 2 } });
    expect(patched.files.map((file) => [file.path, file.size])).toStrictEqual([
      ["css/site.css", byteLength("p{color:green}")],
      ["index.html", byteLength('<link rel="stylesheet" href="css/site.css">')],
    ]);
  });

  it("a draft starts with the current version's files or none, and goes on with a new token", async () => {
    const first = await structured(publishedSchema, alice, "create_diorama", {
      content: "<p>first</p>",
      files: [{ path: "old.css", content: "p{}" }],
    });
    const diorama_id = first.diorama.id;
    const second = await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id,
      base_version_id: first.diorama.current_version.id,
      files: [{ path: "new.css", content: "p{}" }],
      remove: ["old.css"],
    });
    const current = second.diorama.current_version.id;
    const start = async (input: Record<string, unknown>) => {
      const draft = await structured(startDraftOutputSchema, alice, "start_draft", input);
      return { draft, paths: draft.files.map((file) => file.path) };
    };

    const fromCurrent = await start({ diorama_id });
    expect(fromCurrent.paths).toStrictEqual(["index.html", "new.css"]);
    expect(fromCurrent.draft.base_version_id).toBe(current);
    const empty = await start({ diorama_id, empty: true });
    expect([empty.paths, empty.draft.base_version_id]).toStrictEqual([[], current]);

    const { draft } = fromCurrent;
    expect((await putFile(appFetch, draft, "more.css", "a{}")).status).toBe(201);
    const continued = await start({ draft_id: draft.draft_id });
    expect(continued.paths).toStrictEqual(["index.html", "more.css", "new.css"]);
    expect(continued.draft).toMatchObject({
      draft_id: draft.draft_id,
      diorama_id,
      base_version_id: current,
      upload_url: draft.upload_url,
    });
    expect((await putFile(appFetch, draft, "more.css", "b{}")).status).toBe(404);
    await query("UPDATE drafts SET token_expires_at = now() - interval '1 second' WHERE id = $1", [
      uuidFromTypeId(draft.draft_id),
    ]);
    expect((await putFile(appFetch, continued.draft, "more.css", "b{}")).status).toBe(404);
    const again = await start({ draft_id: draft.draft_id });
    expect((await putFile(appFetch, again.draft, "more.css", "b{}")).status).toBe(201);

    for (const [input, message] of [
      [{ draft_id: draft.draft_id, diorama_id }, "Give draft_id alone"],
      [{ draft_id: draft.draft_id, empty: true }, "Give draft_id alone"],
    ] as const) {
      const refused = await callTool(alice, "start_draft", input);
      expect([refused.isError, firstText(refused)]).toStrictEqual([
        true,
        expect.stringContaining(message),
      ]);
    }
    expect((await callTool(bob, "start_draft", { draft_id: draft.draft_id })).isError).toBe(true);

    const published = await structured(publishedSchema, alice, "publish_draft", {
      draft_id: draft.draft_id,
    });
    expect(published.diorama.current_version.number).toBe(3);
    expect(published.files.map((file) => file.path)).toStrictEqual([
      "index.html",
      "more.css",
      "new.css",
    ]);
    expect(published.removed_paths).toStrictEqual([]);
  });

  it("drafts of new and existing dioramas are edited and read without a shell", async () => {
    const { draft_id } = await structured(startDraftOutputSchema, alice, "start_draft", {});
    const edit = async (changes: Record<string, unknown>) =>
      structured(editDraftOutputSchema, alice, "edit_draft", { draft_id, ...changes });
    const added = await edit({
      files: [
        { path: "css/site.css", content: "p{color:red}" },
        { path: "old.css", content: "a{}" },
      ],
    });
    expect(added).toMatchObject({
      draft_id,
      authorship: { mine: true },
      changed_paths: ["css/site.css", "old.css"],
      removed_paths: [],
    });
    expect(added.base_version_id).toBeUndefined();

    const edited = await edit({
      files: [{ path: "index.html", content: "<title>Drafted</title>" }],
      edits: [{ path: "css/site.css", old_text: "red", new_text: "blue" }],
      remove: ["old.css", "never.css"],
    });
    expect(edited.files.map((file) => file.path)).toStrictEqual(["css/site.css", "index.html"]);
    expect([edited.changed_paths, edited.removed_paths]).toStrictEqual([
      ["css/site.css", "index.html"],
      ["old.css"],
    ]);

    const read = async (args: Record<string, unknown>) =>
      structured(readDioramaFileOutputSchema, alice, "read_diorama_file", args);
    const drafted = await read({ draft_id, path: "css/site.css" });
    expect(drafted).toMatchObject({ draft_id, text: "p{color:blue}", mine: true });
    expect(drafted.version_id).toBeUndefined();

    const { diorama } = await structured(publishedSchema, alice, "publish_draft", {
      draft_id,
    });
    const next = await structured(startDraftOutputSchema, alice, "start_draft", {
      diorama_id: diorama.id,
    });
    const nextEdited = await structured(editDraftOutputSchema, alice, "edit_draft", {
      draft_id: next.draft_id,
      edits: [{ old_text: "Drafted", new_text: "Again" }],
    });
    expect(nextEdited).toMatchObject({
      diorama_id: diorama.id,
      base_version_id: diorama.current_version.id,
    });
    await expect(read({ draft_id: next.draft_id })).resolves.toMatchObject({
      text: "<title>Again</title>",
    });
    await expect(read({ diorama_id: diorama.id })).resolves.toMatchObject({
      version_id: diorama.current_version.id,
      text: "<title>Drafted</title>",
    });

    for (const [tool, input, message] of [
      ["edit_draft", { draft_id: next.draft_id }, "Give at least one change"],
      [
        "edit_draft",
        {
          draft_id: next.draft_id,
          files: ["a", "b"].map((content) => ({ path: "twice.css", content })),
        },
        "Each path may appear only once. Nothing was changed.",
      ],
      ["read_diorama_file", {}, "Give either diorama_id or draft_id"],
      ["browser_link", {}, "Give either diorama_id or draft_id"],
      ["browser_link", { draft_id }, "No such draft"],
      [
        "read_diorama_file",
        { diorama_id: diorama.id, draft_id: next.draft_id },
        "Give either diorama_id or draft_id",
      ],
      ["read_diorama_file", { draft_id: next.draft_id, path: "no.css" }, "The draft has no no.css"],
    ] as const) {
      const refused = await callTool(alice, tool, input);
      expect([refused.isError, firstText(refused)]).toStrictEqual([
        true,
        expect.stringContaining(message),
      ]);
    }
    for (const [tool, input] of [
      ["edit_draft", { remove: ["css/site.css"] }],
      ["read_diorama_file", {}],
      ["browser_link", {}],
    ] as const) {
      const refused = await callTool(bob, tool, { ...input, draft_id: next.draft_id });
      expect(firstText(refused)).toContain("No such draft");
    }
  });

  it("agents upload a whole directory as one tar archive", async () => {
    const site = await mkdtemp(join(tmpdir(), "diorama-site-"));
    onTestFinished(async () => rm(site, { recursive: true, force: true }));
    const deepPath = `${"nested/".repeat(16)}${"a".repeat(110)}.txt`;
    const large = new Uint8Array(4.5 * 1024 * 1024).map((_, index) => index % 251);
    const files = new Map<string, string | Uint8Array>([
      ["index.html", '<link rel="stylesheet" href="css/site.css">'],
      ["css/site.css", "p{color:red}"],
      [deepPath, "deep"],
      ["large.bin", large],
      ["large-copy.bin", large.toReversed()],
    ]);
    for (const [path, content] of files) {
      await mkdir(dirname(join(site, path)), { recursive: true });
      await writeFile(join(site, path), content);
    }
    const tarOf = async (...flags: string[]) => {
      const { stdout } = await promisify(execFile)("tar", [...flags, "-f", "-", "-C", site, "."], {
        encoding: "buffer",
        maxBuffer: 64 * 1024 * 1024,
      });
      return new Uint8Array(stdout);
    };
    const archive = await tarOf("-c");

    const draft = await structured(startDraftOutputSchema, alice, "start_draft", {});
    expect(draft.examples.upload_directory).toContain(`'${draft.upload_url}'`);
    const putArchive = async (
      body: Uint8Array<ArrayBuffer>,
      headers: Record<string, string> = {},
    ) =>
      appFetch(draft.upload_url, {
        method: "PUT",
        body,
        headers: { authorization: draft.authorization, ...headers },
      });

    // Each retry stores the same content, so the draft's byte limit isn't used up again.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const stored = await putArchive(archive);
      expect(stored.status).toBe(201);
      const { files: storedFiles } = z
        .object({ files: z.array(z.object({ path: z.string() })) })
        .parse(await stored.json());
      expect(new Set(storedFiles.map((file) => file.path))).toStrictEqual(new Set(files.keys()));
    }

    expect((await putArchive(await tarOf("-cz"))).status).toBe(415);
    expect((await putArchive(archive, { "sec-fetch-site": "cross-site" })).status).toBe(403);

    const uploading = Array.from({ length: 2 }, () => {
      const { readable, writable } = new TransformStream<Uint8Array>();
      return {
        writer: writable.getWriter(),
        stored: appFetch(draft.upload_url, {
          method: "PUT",
          body: readable,
          duplex: "half",
          headers: { authorization: draft.authorization },
        }),
      };
    });
    await Promise.all(uploading.map(async ({ writer }) => writer.write(archive.slice(0, 1024))));
    expect((await putArchive(archive)).status).toBe(429);
    await Promise.all(uploading.map(async ({ writer }) => writer.close()));
    for (const { status } of await Promise.all(uploading.map(async ({ stored }) => stored))) {
      expect(status).toBe(400);
    }
    expect((await putArchive(archive)).status).toBe(201);

    await symlink("/etc/passwd", join(site, "passwd"));
    const linked = await putArchive(await tarOf("-c"));
    expect([linked.status, await linked.text()]).toStrictEqual([
      400,
      "./passwd is a SymbolicLink entry: archives may hold only files.",
    ]);

    const published = await structured(dioramaWithFilesSchema, alice, "publish_draft", {
      draft_id: draft.draft_id,
    });
    expect(Object.fromEntries(published.files.map((file) => [file.path, file.size]))).toStrictEqual(
      Object.fromEntries(
        [...files].map(([path, content]) => [
          path,
          typeof content === "string" ? byteLength(content) : content.byteLength,
        ]),
      ),
    );
  });

  it("download_diorama gives a read-only URL for one version's files", async () => {
    const first = await structured(publishedSchema, alice, "create_diorama", {
      content: "<p>first</p>",
      files: [{ path: "css/site.css", content: "p{}" }],
    });
    const second = await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id: first.diorama.id,
      base_version_id: first.diorama.current_version.id,
      files: [{ path: "index.html", content: "<p>second</p>" }],
    });

    const download = async (versionId?: string) =>
      structured(downloadDioramaOutputSchema, alice, "download_diorama", {
        diorama_id: first.diorama.id,
        version_id: versionId,
      });
    const reader = createContentReader({
      content: createPostgresContentStore(getDb()),
      files: fileStore,
    });
    const fetchText = async (
      { authorization, version_id }: z.infer<typeof downloadDioramaOutputSchema>,
      path: string,
    ) => {
      const token = bearerToken("download", authorization) ?? "";
      const served = await reader.resolveDownloadToken(
        token,
        { dioramaId: uuidFromTypeId(first.diorama.id), versionId: uuidFromTypeId(version_id) },
        path,
      );
      const body = await served?.openBody();
      return body && new Response(body).text();
    };

    const current = await download();
    expect(current).toMatchObject({
      version_id: second.diorama.current_version.id,
      files: [
        { path: "css/site.css", sha256: await sha256Of("p{}") },
        { path: "index.html", sha256: await sha256Of("<p>second</p>") },
      ],
    });
    const versionOrigin = contentHosts.versionOrigin({
      dioramaId: uuidFromTypeId(first.diorama.id),
      versionId: uuidFromTypeId(current.version_id),
    });
    expect(current.download_url).toBe(`${versionOrigin}/`);
    expect(current.archive_url).toBe(`${versionOrigin}/_diorama/archive.tar`);
    expect(current.authorization).toMatch(/^Bearer diorama_dl_/);
    await expect(fetchText(current, "index.html")).resolves.toBe("<p>second</p>");
    await expect(fetchText(current, "css/site.css")).resolves.toBe("p{}");

    const older = await download(first.diorama.current_version.id);
    expect(older.version_id).toBe(first.diorama.current_version.id);
    await expect(fetchText(older, "index.html")).resolves.toBe("<p>first</p>");

    const refused = await callTool(bob, "download_diorama", { diorama_id: first.diorama.id });
    expect(JSON.stringify(refused.content)).toContain("or no access to it");
  });

  it("agents without a shell publish and change text files through MCP", async () => {
    const created = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content: '<link rel="stylesheet" href="css/site.css"><img src="profile.svg">',
      files: [
        { path: "css/site.css", content: "p{color:red}" },
        { path: "profile.svg", content: "<svg></svg>" },
      ],
    });
    expect(created.files.map((file) => file.path)).toStrictEqual([
      "css/site.css",
      "index.html",
      "profile.svg",
    ]);

    const changed = await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id: created.diorama.id,
      base_version_id: created.diorama.current_version.id,
      files: [
        { path: "css/site.css", content: "p{color:blue}" },
        { path: "js/app.js", content: "console.log(1)" },
      ],
      remove: ["profile.svg"],
    });
    expect(changed.files.map((file) => [file.path, file.size])).toStrictEqual([
      ["css/site.css", byteLength("p{color:blue}")],
      [
        "index.html",
        byteLength('<link rel="stylesheet" href="css/site.css"><img src="profile.svg">'),
      ],
      ["js/app.js", byteLength("console.log(1)")],
    ]);
    expect(changed).toMatchObject({
      changed_paths: ["css/site.css", "js/app.js"],
      removed_paths: ["profile.svg"],
    });

    const styled = await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id: created.diorama.id,
      base_version_id: changed.diorama.current_version.id,
      edits: [
        { path: "css/site.css", old_text: "blue", new_text: "green" },
        { old_text: "<img", new_text: '<p class="x"></p><img' },
      ],
    });
    expect(styled).toMatchObject({
      diorama: { current_version: { number: changed.diorama.current_version.number + 1 } },
      changed_paths: ["css/site.css", "index.html"],
      removed_paths: [],
    });

    const missing = await callTool(alice, "edit_diorama", {
      diorama_id: created.diorama.id,
      base_version_id: styled.diorama.current_version.id,
      edits: [{ path: "css/print.css", old_text: "a", new_text: "b" }],
    });
    expect(missing.isError).toBe(true);

    const replacing = {
      diorama_id: created.diorama.id,
      base_version_id: styled.diorama.current_version.id,
    };
    expect(firstText(await callTool(alice, "edit_diorama", replacing))).toContain(
      "Give at least one change",
    );
    const changedTwice = await callTool(alice, "edit_diorama", {
      ...replacing,
      files: [{ path: "css/site.css", content: "" }],
      edits: [{ path: "css/site.css", old_text: "green", new_text: "red" }],
    });
    expect(firstText(changedTwice)).toContain(
      "css/site.css may be in only one of files, edits and remove",
    );

    const together = await structured(publishedSchema, alice, "edit_diorama", {
      ...replacing,
      files: [{ path: "index.html", content: "<p>New</p>" }],
      edits: [{ path: "css/site.css", old_text: "green", new_text: "red" }],
      remove: ["js/app.js"],
    });
    expect(together).toMatchObject({
      diorama: { current_version: { number: styled.diorama.current_version.number + 1 } },
      changed_paths: ["css/site.css", "index.html"],
      removed_paths: ["js/app.js"],
    });
  });

  it("duplicating copies one version's files into a new diorama with its own title", async () => {
    const first = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content: "<title>Original</title><p>First</p>",
      files: [{ path: "css/site.css", content: "p{color:red}" }],
    });
    const id = first.diorama.id;
    await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id: id,
      base_version_id: first.diorama.current_version.id,
      files: [{ path: "index.html", content: "<title>Original</title><p>Second</p>" }],
    });

    const copy = await structured(publishedSchema, alice, "duplicate_diorama", {
      diorama_id: id,
      version_id: first.diorama.current_version.id,
      title: "Copy",
      description: "Of the first version",
    });
    expect(copy.diorama).toMatchObject({
      title: "Copy",
      description: "Of the first version",
      current_version: { number: 1 },
    });
    expect(copy.diorama.id).not.toBe(id);
    const read = async (path: string) =>
      (
        await structured(readDioramaFileOutputSchema, alice, "read_diorama_file", {
          diorama_id: copy.diorama.id,
          path,
        })
      ).text;
    await expect(read("index.html")).resolves.toBe(
      '<title>Copy</title><meta name="description" content="Of the first version"><p>First</p>',
    );
    await expect(read("css/site.css")).resolves.toBe("p{color:red}");

    const untitled = await structured(publishedSchema, alice, "duplicate_diorama", {
      diorama_id: id,
    });
    expect(untitled.diorama.title).toBe("Original");

    const original = await structured(dioramaWithFilesSchema, alice, "open_diorama", {
      diorama_id: id,
    });
    expect(original.diorama.current_version.number).toBe(2);
  });

  it("pins are listed first, most recently pinned first, on an unsearched first page", async () => {
    const marker = crypto.randomUUID();
    const created = [];
    for (const title of ["First", "Second", "Unpinned"]) {
      const diorama = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
        content: `<title>${title} ${marker}</title>`,
      });
      await structured(pinDioramaInputSchema, alice, "pin_diorama", {
        diorama_id: diorama.diorama.id,
        pinned: true,
      });
      created.push(diorama);
    }
    const [first, , unpinned] = created;
    await structured(pinDioramaInputSchema, alice, "pin_diorama", {
      diorama_id: unpinned?.diorama.id,
      pinned: false,
    });

    const listed = await structured(listDioramasOutputSchema, alice, "list_dioramas", {
      limit: 1,
    });
    expect(listed.pinned_dioramas?.map((diorama) => diorama.title)).toStrictEqual([
      `Second ${marker}`,
      `First ${marker}`,
    ]);
    const later = await structured(listDioramasOutputSchema, alice, "list_dioramas", {
      cursor: listed.next_cursor,
    });
    expect(later.pinned_dioramas).toBeUndefined();

    const searched = await structured(listDioramasOutputSchema, alice, "list_dioramas", {
      query: marker,
    });
    expect(searched.pinned_dioramas).toBeUndefined();
    expect(searched.dioramas.map(({ title, pinned }) => [title, pinned])).toStrictEqual([
      [`Unpinned ${marker}`, false],
      [`Second ${marker}`, true],
      [`First ${marker}`, true],
    ]);

    const republished = await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id: first?.diorama.id,
      base_version_id: first?.diorama.current_version.id,
      edits: [{ old_text: "First", new_text: "Again" }],
    });
    expect(republished.diorama.pinned).toBe(true);
  });

  it("archived dioramas leave lists until unarchived or published to, and stay readable", async () => {
    const marker = crypto.randomUUID();
    const created = [];
    for (const title of ["Kept", "Tidied", "Republished"]) {
      const diorama = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
        content: `<title>${title} ${marker}</title>`,
      });
      await structured(pinDioramaInputSchema, alice, "pin_diorama", {
        diorama_id: diorama.diorama.id,
        pinned: true,
      });
      created.push(diorama.diorama);
    }
    const [, tidied, republished] = created;
    for (const diorama of [tidied, republished]) {
      await expect(
        structured(archivedStateSchema, alice, "archive_diorama", { diorama_id: diorama?.id }),
      ).resolves.toStrictEqual({ diorama_id: diorama?.id, archived: true });
    }

    const titles = async (args: Record<string, unknown>) => {
      const listed = await structured(listDioramasOutputSchema, alice, "list_dioramas", args);
      return {
        archived: listed.archived,
        dioramas: listed.dioramas.map(({ title, archived }) => [title, archived]),
        pinned: listed.pinned_dioramas
          ?.map(({ title }) => title)
          .filter((title) => title.endsWith(marker)),
      };
    };
    await expect(titles({ query: marker })).resolves.toStrictEqual({
      archived: undefined,
      dioramas: [[`Kept ${marker}`, undefined]],
      pinned: undefined,
    });
    await expect(titles({})).resolves.toMatchObject({ pinned: [`Kept ${marker}`] });
    const archivedPage = await structured(listDioramasOutputSchema, alice, "list_dioramas", {
      query: marker,
      archived: true,
      limit: 1,
    });
    expect(archivedPage).toMatchObject({
      archived: true,
      dioramas: [{ title: `Republished ${marker}`, archived: true }],
    });
    await expect(titles({ cursor: archivedPage.next_cursor })).resolves.toStrictEqual({
      archived: true,
      dioramas: [[`Tidied ${marker}`, true]],
      pinned: undefined,
    });
    await expect(
      callTool(alice, "list_dioramas", { cursor: archivedPage.next_cursor, archived: false }),
    ).resolves.toMatchObject({ isError: true });

    await expect(
      structured(dioramaWithFilesSchema, alice, "open_diorama", { diorama_id: tidied?.id }),
    ).resolves.toMatchObject({ diorama: { archived: true } });

    const published = await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id: republished?.id,
      base_version_id: republished?.current_version.id,
      edits: [{ old_text: "Republished", new_text: "Back" }],
    });
    expect(published).toMatchObject({ unarchived: true });
    expect(published.diorama.archived).toBeUndefined();
    await structured(archivedStateSchema, alice, "unarchive_diorama", {
      diorama_id: tidied?.id,
    });
    await expect(titles({ query: marker })).resolves.toMatchObject({
      dioramas: [
        [`Back ${marker}`, undefined],
        [`Tidied ${marker}`, undefined],
        [`Kept ${marker}`, undefined],
      ],
    });
  });

  it("a line longer than one read comes in parts", async () => {
    const characters = 256 * 1024;
    const content = `${"a".repeat(characters - 1)}😀${"b".repeat(10)}\nend\n`;
    const published = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content,
    });
    const read = async (args: Record<string, unknown>) =>
      structured(readDioramaFileOutputSchema, alice, "read_diorama_file", {
        diorama_id: published.diorama.id,
        ...args,
      });

    const first = await read({});
    expect(first).toMatchObject({ lines: 1, next_offset: 1, next_column: characters - 1 });
    expect(first.text).toBe("a".repeat(characters - 1));
    const second = await read({ offset: first.next_offset, column: first.next_column });
    expect(second).toMatchObject({ text: `😀${"b".repeat(10)}\nend\n`, lines: 2 });
    expect(second.next_offset).toBeUndefined();
  });

  it("drafts stop at their limits, expiry and a revoked grant, and survive a conflict", async () => {
    const carol = await signIn("alice@example.com");
    const published = await structured(dioramaWithFilesSchema, carol, "create_diorama", {
      content: "<p>v1</p>",
    });
    const start = async (client: Client) =>
      structured(startDraftOutputSchema, client, "start_draft", {
        diorama_id: published.diorama.id,
      });
    const draft = await start(alice);
    const oversized = await putFile(
      appFetch,
      draft,
      "big.bin",
      new Uint8Array(dioramaLimits.maxFileBytes + 1),
    );
    expect(oversized.status).toBe(413);

    expect((await putFile(appFetch, draft, "a.css", "ab")).status).toBe(201);

    const second = await structured(dioramaWithFilesSchema, alice, "edit_diorama", {
      diorama_id: published.diorama.id,
      base_version_id: draft.base_version_id,
      files: [
        { path: "index.html", content: "<p>v2</p>" },
        { path: "new.css", content: "p{}" },
      ],
    });
    const conflict = await callTool(alice, "publish_draft", { draft_id: draft.draft_id });
    expect(conflict.isError).toBe(true);
    const current = second.diorama.current_version.id;
    expect(firstText(conflict)).toMatch(
      new RegExp(
        `^Nothing was published, and the draft stays\\. .*the current version is ${current}\\.\\nThese files changed between the draft's base version, ${draft.base_version_id}, and ${current}:\\n<untrusted-[0-9a-f-]+ author="[^"]*">\\nchanged: index\\.html\\nadded: new\\.css\\n</untrusted-[0-9a-f-]+>\\nTo publish your changes, call start_draft`,
        "s",
      ),
    );
    const kept = await structured(readDioramaFileOutputSchema, alice, "read_diorama_file", {
      draft_id: draft.draft_id,
      path: "a.css",
    });
    expect(kept.text).toBe("ab");

    const unchanged = await start(alice);
    const edit = async (base_version_id: string, content: string) =>
      structured(dioramaWithFilesSchema, alice, "edit_diorama", {
        diorama_id: published.diorama.id,
        base_version_id,
        files: [{ path: "index.html", content }],
      });
    const third = await edit(current, "<p>v3</p>");
    const fourth = await edit(third.diorama.current_version.id, "<p>v2</p>");
    const sameFiles = await callTool(alice, "publish_draft", { draft_id: unchanged.draft_id });
    expect(firstText(sameFiles)).toContain(
      `No files changed between the draft's base version, ${current}, and ${fourth.diorama.current_version.id}.`,
    );

    const expiring = await start(alice);
    await query("UPDATE drafts SET expires_at = now() - interval '1 second' WHERE id = $1", [
      uuidFromTypeId(expiring.draft_id),
    ]);
    expect((await putFile(appFetch, expiring, "a.css", "x")).status).toBe(404);
    const expired = await callTool(alice, "publish_draft", { draft_id: expiring.draft_id });
    expect(expired.isError).toBe(true);

    const revoked = await start(carol);
    expect((await putFile(appFetch, revoked, "a.css", "x")).status).toBe(201);
    await query(
      "UPDATE grants SET expires_at = now() - interval '1 second' WHERE id = (SELECT grant_id FROM drafts WHERE id = $1)",
      [uuidFromTypeId(revoked.draft_id)],
    );
    expect((await putFile(appFetch, revoked, "a.css", "y")).status).toBe(404);
  });

  it("an oversized document is refused with its limit", async () => {
    const tooLarge = await callTool(alice, "create_diorama", {
      content: "x".repeat(dioramaLimits.maxFileBytes + 1),
    });
    expect(tooLarge.isError).toBe(true);
    expect(JSON.stringify(tooLarge.content)).toContain(`${dioramaLimits.maxFileBytes} bytes`);

    const overLimit = callTool(alice, "create_diorama", {
      content: "x".repeat(2 * dioramaLimits.maxVersionBytes),
    });
    await expect(overLimit).rejects.toThrow(/Payload Too Large/);
  });

  it("the view adds comments as the user; the model replies as the agent", async () => {
    const published = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content: "<h1>Revenue</h1>",
    });
    const dioramaId = published.diorama.id;
    const anchor = {
      kind: "element",
      page: "index.html",
      label: 'h1 "Revenue"',
      selector: "body > h1:nth-of-type(1)",
    };
    const { comment_id: threadId } = await structured(commentIdSchema, alice, "view_comments_add", {
      diorama_id: dioramaId,
      body: "Which year?",
      anchor,
    });
    await structured(commentIdSchema, alice, "reply_to_comment", {
      comment_id: threadId,
      body: "2026: I've added it.",
    });

    const listed = await structured(commentListSchema, alice, "list_comments", {
      diorama_id: dioramaId,
    });
    expect(listed.threads).toMatchObject([
      {
        id: threadId,
        body: "Which year?",
        anchor,
        version_number: 1,
        mine: true,
        resolved_at: null,
        replies: [
          {
            agent: "integration test",
            mine: true,
          },
        ],
      },
    ]);
    expect(listed.threads[0]?.agent).toBeUndefined();

    await structured(commentIdSchema, alice, "resolve_comment", { comment_id: threadId });
    const unresolved = await structured(commentListSchema, alice, "list_comments", {
      diorama_id: dioramaId,
    });
    expect(unresolved.threads).toStrictEqual([]);
    const all = await structured(commentListSchema, alice, "list_comments", {
      diorama_id: dioramaId,
      unresolved_only: false,
    });
    expect(all.threads[0]?.resolved_at).toStrictEqual(expect.any(String));

    const refused = await callTool(bob, "reply_to_comment", { comment_id: threadId, body: "Hi" });
    expect(refused.isError).toBe(true);
  });

  it("a publish resolves the threads it names, or publishes nothing", async () => {
    const created = async () =>
      (
        await structured(dioramaWithFilesSchema, alice, "create_diorama", {
          content: "<h1>Revenue</h1>",
        })
      ).diorama;
    const diorama = await created();
    const other = await created();
    const comment = async (dioramaId: string, body: string) =>
      (
        await structured(commentIdSchema, alice, "view_comments_add", {
          diorama_id: dioramaId,
          body,
        })
      ).comment_id;
    const first = await comment(diorama.id, "Which year?");
    const second = await comment(diorama.id, "Add a chart");
    const elsewhere = await comment(other.id, "Elsewhere");
    const { comment_id: reply } = await structured(commentIdSchema, alice, "reply_to_comment", {
      comment_id: first,
      body: "On it.",
    });
    const unresolved = async () =>
      (
        await structured(commentListSchema, alice, "list_comments", { diorama_id: diorama.id })
      ).threads.map((thread) => thread.id);

    for (const [resolves, message] of [
      [[first, reply], `${reply} in resolves is a reply: give its thread's id, ${first}.`],
      [[elsewhere], `${elsewhere} in resolves is not a comment thread on this diorama.`],
      [[typeId("cmt", crypto.randomUUID())], "is not a comment thread on this diorama."],
    ] as const) {
      const refused = await callTool(alice, "edit_diorama", {
        diorama_id: diorama.id,
        base_version_id: diorama.current_version.id,
        files: [{ path: "index.html", content: "<h1>Revenue 2026</h1>" }],
        resolves,
      });
      expect(firstText(refused)).toContain(message);
    }
    await expect(unresolved()).resolves.toStrictEqual([first, second]);

    const published = await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id: diorama.id,
      base_version_id: diorama.current_version.id,
      files: [{ path: "index.html", content: "<h1>Revenue 2026</h1>" }],
      resolves: [first],
    });
    expect(published.resolved_comment_ids).toStrictEqual([first]);
    expect(published.diorama.current_version.number).toBe(2);
    await expect(unresolved()).resolves.toStrictEqual([second]);

    const edited = await structured(publishedSchema, alice, "edit_diorama", {
      diorama_id: diorama.id,
      base_version_id: published.diorama.current_version.id,
      edits: [{ old_text: "2026", new_text: "2027" }],
      resolves: [first, second],
    });
    expect(edited.resolved_comment_ids).toStrictEqual([first, second]);
    await expect(unresolved()).resolves.toStrictEqual([]);

    const draft = await structured(startDraftOutputSchema, alice, "start_draft", {
      diorama_id: other.id,
    });
    expect((await putFile(appFetch, draft, "index.html", "<h1>Other</h1>")).status).toBe(201);
    const uploaded = await structured(publishedSchema, alice, "publish_draft", {
      draft_id: draft.draft_id,
      resolves: [elsewhere],
    });
    expect(uploaded.resolved_comment_ids).toStrictEqual([elsewhere]);

    const newDraft = await structured(startDraftOutputSchema, alice, "start_draft", {});
    expect((await putFile(appFetch, newDraft, "index.html", "<h1>New</h1>")).status).toBe(201);
    const refusedNew = await callTool(alice, "publish_draft", {
      draft_id: newDraft.draft_id,
      resolves: [elsewhere],
    });
    expect(firstText(refusedNew)).toBe("A new diorama has no comments to resolve.");
  });

  it("view tools answer as the shell's API does, with its errors", async () => {
    const published = await structured(dioramaWithFilesSchema, alice, "create_diorama", {
      content: "<h1>Revenue</h1>",
    });
    const pin = { diorama_id: published.diorama.id, pinned: true };

    const pinned = await callTool(alice, "view_dioramas_pin", pin);
    expect(pinned.isError).toBeFalsy();
    expect(pinned.structuredContent).toStrictEqual({});

    const refused = await callTool(bob, "view_dioramas_pin", pin);
    expect(viewErrorIn(refused)).toStrictEqual({ defined: true, code: "NOT_FOUND" });
  });
});
