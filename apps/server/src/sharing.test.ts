import { setTimeout } from "node:timers/promises";

import { hasRole, type SharedRole } from "@diorama-server/core/auth/roles";
import { maxSharingEntries } from "@diorama-server/core/sharing/sharing-changes";
import type { AccessEntry } from "@diorama-server/core/sharing/sharing-store";
import { everyoneWith, personWith, shareDiorama } from "@diorama-server/core/testing";
import { type TypeId, typeId, uuidFromTypeId } from "@diorama-server/core/type-ids";
import { commentLimits } from "@diorama-server/protocol/comment-limits";
import { createPostgresStores } from "@diorama-server/storage-postgres/stores";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { isORPCErrorJson } from "@orpc/client";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  callTool,
  config,
  connect,
  createTestOAuthClient,
  endlessBody,
  firstText,
  putFile,
  requestRefresh,
  signInToApp,
  signInToMcp,
  startServer,
  structured,
} from "../test/testing.ts";

import { apiContract } from "./shared/api.ts";
import { commentIdSchema, modelCommentListSchema } from "./shared/comments.ts";
import {
  dioramaWithFilesSchema,
  listDioramasOutputSchema,
  publishedSchema,
  revertedSchema,
  startDraftOutputSchema,
  versionHistorySchema,
} from "./shared/diorama-tools.ts";
import { privateAreaListSchema } from "./shared/private-areas.ts";
import { agentProposalSchema, sharingProposalSchema } from "./shared/sharing-proposals.ts";
import { dioramaSharingSchema, foundPeopleSchema } from "./shared/sharing.ts";
import { thumbnailPath } from "./shared/thumbnails.ts";

const getDb = useTestDatabase();

const missing = crypto.randomUUID();
const cover = "<svg xmlns='http://www.w3.org/2000/svg'/>";
const page = '<title>Plan</title><meta property="og:image" content="cover.svg"><p>Plan</p>';

type Api = { method: string; path: string; body?: unknown };
type Attempt = {
  minimumRole: "commenter" | "editor" | "owner";
  tool: string;
  args?: Record<string, unknown>;
  api?: Api;
};
const hasApi = (attempt: Attempt): attempt is Attempt & { api: Api } => attempt.api !== undefined;
const longestWhenEscaped = (length: number) => "\u0001".repeat(length);
const longestSelectorWhenEscaped = `#${String.raw`\\`.repeat((commentLimits.maxSelectorLength - 2) / 2)}`;
const errorSchema = z.object({ code: z.string(), message: z.string() });

const sharingPath = (id: string) => `/api/dioramas/${id}/sharing`;

describe("a shared diorama", () => {
  type Person = Awaited<ReturnType<typeof signIn>>;
  let appFetch: typeof fetch;
  let alice: Person;
  let bob: Person;
  let carol: Person;

  const signIn = async (login: string) => {
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, login);
    const { browse, principal } = await signInToApp(appFetch, login);
    const request = async (method: string, path: string, body?: unknown, headers = {}) => {
      const { response } = await browse(new URL(path, config.publicUrl), {
        method,
        headers: {
          "sec-fetch-site": "same-origin",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return response;
    };
    return {
      client: await connect(oauthClient, appFetch),
      oauthClient,
      principal,
      request,
      browse,
    };
  };

  beforeAll(async () => {
    appFetch = await startServer(getDb);
    alice = await signIn("alice@example.com");
    bob = await signIn("bob@example.com");
    carol = await signIn("carol@example.com");
    return async () => Promise.all([alice, bob, carol].map(async ({ client }) => client.close()));
  });

  const share = async (dioramaId: TypeId<"dio">, entries: AccessEntry[]) =>
    shareDiorama(
      createPostgresStores(getDb()),
      alice.principal,
      uuidFromTypeId(dioramaId),
      entries,
    );

  const publishAs = async (person: Person, entries: AccessEntry[] = []) => {
    const { diorama } = await structured(dioramaWithFilesSchema, person.client, "create_diorama", {
      files: [{ path: "cover.svg", content: cover }],
      content: page,
    });
    if (entries.length > 0) await share(diorama.id, entries);
    return diorama;
  };

  it("the API takes the largest comment and refuses an oversized body", async () => {
    const { id } = await publishAs(alice);
    const part = {
      kind: "element",
      selector: longestSelectorWhenEscaped,
      quote: {
        exact: longestWhenEscaped(commentLimits.maxQuoteLength),
        prefix: longestWhenEscaped(commentLimits.maxContextLength),
        suffix: longestWhenEscaped(commentLimits.maxContextLength),
      },
    };
    const added = await alice.request("POST", `/api/dioramas/${id}/comments`, {
      body: longestWhenEscaped(commentLimits.maxBodyLength),
      anchor: {
        kind: "group",
        page: "index.html",
        label: longestWhenEscaped(commentLimits.maxLabelLength),
        parts: Array.from({ length: commentLimits.maxGroupParts }, () => part),
      },
    });
    expect(added.status).toBe(201);

    const url = new URL(`/api/dioramas/${id}/comments`, config.publicUrl);
    const init = {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
    };
    const body = " ".repeat(1024 * 1024);
    for (const oversized of [
      { ...init, ...endlessBody() },
      { ...init, body, headers: { ...init.headers, "content-length": String(body.length) } },
    ]) {
      const { response } = await alice.browse(url, oversized);
      expect(response.status).toBe(413);
      expect(isORPCErrorJson(await response.json())).toBe(true);
    }
    const signedOut = await appFetch(url, { ...init, ...endlessBody() });
    expect(signedOut.status).toBe(401);
  });

  const startDraft = async (person: Person, diorama_id: string) =>
    structured(startDraftOutputSchema, person.client, "start_draft", { diorama_id });

  const commentAs = async (person: Person, diorama_id: string) =>
    structured(commentIdSchema, person.client, "view_comments_add", { diorama_id, body: "Hi" });

  const attempts: Attempt[] = [
    {
      minimumRole: "editor",
      tool: "edit_diorama",
      args: { edits: [{ old_text: "<p>Plan", new_text: "<p>New" }] },
    },
    { minimumRole: "editor", tool: "start_draft" },
    {
      minimumRole: "editor",
      tool: "view_dioramas_update_details",
      args: { title: "New", description: "" },
      api: { method: "PATCH", path: "", body: { title: "New", description: "" } },
    },
    {
      minimumRole: "commenter",
      tool: "view_comments_add",
      args: { body: "Hi" },
      api: { method: "POST", path: "/comments", body: { body: "Hi" } },
    },
    {
      minimumRole: "owner",
      tool: "archive_diorama",
      api: { method: "PUT", path: "/archived", body: { archived: true } },
    },
    {
      minimumRole: "owner",
      tool: "unarchive_diorama",
      api: { method: "PUT", path: "/archived", body: { archived: false } },
    },
    { minimumRole: "owner", tool: "delete_diorama", api: { method: "DELETE", path: "" } },
  ];

  it.each(["viewer", "commenter", "editor"] as const)(
    "a %s who may not do something is told their role, by every tool and endpoint",
    async (role) => {
      const { id, current_version: version } = await publishAs(alice, [
        personWith(role, bob.principal),
      ]);
      const baseOf = (tool: string, base_version_id: string) => ({
        diorama_id: id,
        ...(tool === "edit_diorama" ? { base_version_id } : {}),
      });
      const refused = attempts.filter(({ minimumRole }) => !hasRole(role, minimumRole));
      const allowed = attempts.filter((attempt) => !refused.includes(attempt));

      for (const { tool, args } of refused) {
        const result = await callTool(bob.client, tool, {
          ...baseOf(tool, version.id),
          ...args,
        });
        expect(result.isError, tool).toBe(true);
        expect(firstText(result), tool).toContain(`your role on it is ${role}`);
        expect(JSON.stringify(result), tool).not.toContain("alice@example.com");
      }
      for (const { tool, api } of refused.filter(hasApi)) {
        const response = await bob.request(api.method, `/api/dioramas/${id}${api.path}`, api.body);
        expect(response.status, tool).toBe(403);
        const { code, message } = errorSchema.parse(await response.json());
        expect(code, tool).toBe("FORBIDDEN");
        expect(message, tool).toContain(`your role on it is ${role}`);
      }
      const opened = await structured(dioramaWithFilesSchema, alice.client, "open_diorama", {
        diorama_id: id,
      });
      expect(opened.diorama.current_version.id).toBe(version.id);

      for (const { tool, args } of allowed) {
        const { diorama } = await structured(dioramaWithFilesSchema, bob.client, "open_diorama", {
          diorama_id: id,
        });
        const result = await callTool(bob.client, tool, {
          ...baseOf(tool, diorama.current_version.id),
          ...args,
        });
        expect(result.isError, `${tool}: ${firstText(result)}`).toBeFalsy();
      }
    },
  );

  it("only the owner lists and clears what others keep private in its page data", async () => {
    const { id } = await publishAs(alice, [personWith("editor", bob.principal)]);
    const bobId = typeId("usr", bob.principal.id);
    const path = `data/users/${bobId}/note`;
    const written = await callTool(bob.client, "write_data", {
      diorama_id: id,
      writes: [{ op: "set", path, data: { text: "Secret" }, ifVersion: null }],
    });
    expect(written.isError, firstText(written)).toBeFalsy();

    const areas = `/api/dioramas/${id}/private-areas`;
    for (const [person, status] of [
      [bob, 403],
      [carol, 404],
    ] as const) {
      expect((await person.request("GET", areas)).status).toBe(status);
      expect((await person.request("DELETE", `${areas}/${bobId}`)).status).toBe(status);
    }

    const list = async () => {
      const response = await alice.request("GET", areas);
      return privateAreaListSchema.parse(await response.json());
    };
    await expect(list()).resolves.toStrictEqual({
      areas: [
        {
          user_id: bobId,
          name: "Bob",
          email: "bob@example.com",
          documents: 1,
          bytes: expect.any(Number) as unknown,
        },
      ],
    });
    expect((await alice.request("DELETE", `${areas}/${bobId}`)).status).toBe(204);
    await expect(list()).resolves.toStrictEqual({ areas: [] });
  });

  it("every reader opens, lists, copies and pins it", async () => {
    const diorama = await publishAs(alice, [personWith("viewer", bob.principal)]);
    const diorama_id = diorama.id;
    const listed = await structured(listDioramasOutputSchema, bob.client, "list_dioramas", {});
    expect(listed.dioramas.map(({ id }) => id)).toContain(diorama_id);
    for (const [tool, args] of Object.entries({
      open_diorama: {},
      read_diorama_file: {},
      download_diorama: {},
      browser_link: {},
      list_comments: {},
      pin_diorama: { pinned: true },
    })) {
      const result = await callTool(bob.client, tool, { diorama_id, ...args });
      expect(result.isError, tool).toBeFalsy();
    }
    const { diorama: copy } = await structured(
      dioramaWithFilesSchema,
      bob.client,
      "duplicate_diorama",
      { diorama_id },
    );

    await share(diorama_id, []);
    const relisted = await structured(listDioramasOutputSchema, bob.client, "list_dioramas", {});
    const ids = [...relisted.dioramas, ...(relisted.pinned_dioramas ?? [])].map(({ id }) => id);
    expect(ids).not.toContain(diorama_id);
    expect(ids).toContain(copy.id);
    const opened = await callTool(bob.client, "open_diorama", { diorama_id: copy.id });
    expect(opened.isError).toBeFalsy();
  });

  it("the highest of a person's roles counts", async () => {
    const { id } = await publishAs(alice, [
      personWith("viewer", bob.principal),
      everyoneWith("commenter"),
    ]);
    await expect(commentAs(bob, id)).resolves.toBeDefined();
  });

  it("without access, a diorama looks like one that doesn't exist or is deleted", async () => {
    const { id: unreadable, current_version: version } = await publishAs(alice);
    const { id: deleted } = await publishAs(alice, [personWith("editor", bob.principal)]);
    const { comment_id: hiddenThread } = await commentAs(alice, unreadable);
    await callTool(alice.client, "delete_diorama", { diorama_id: deleted });

    const tools = [
      ...attempts,
      { tool: "open_diorama", args: {} },
      { tool: "restore_diorama", args: {} },
      { tool: "list_versions", args: {} },
      { tool: "revert_to_version", args: { version_id: version.id } },
      { tool: "duplicate_diorama", args: {} },
      { tool: "list_comments", args: {} },
      { tool: "read_data", args: { path: "a/b" } },
    ];
    const callOn = async (diorama_id: string, { tool, args }: Pick<Attempt, "tool" | "args">) =>
      callTool(bob.client, tool, { diorama_id, base_version_id: version.id, ...args });
    for (const attempt of tools) {
      const onMissing = await callOn(typeId("dio", missing), attempt);
      expect(onMissing.isError, attempt.tool).toBe(true);
      await expect(callOn(unreadable, attempt), attempt.tool).resolves.toStrictEqual(onMissing);
      await expect(callOn(deleted, attempt), attempt.tool).resolves.toStrictEqual(onMissing);
    }
    const comments = await Promise.all(
      [typeId("cmt", missing), hiddenThread].map(async (comment_id) =>
        callTool(bob.client, "resolve_comment", { comment_id }),
      ),
    );
    expect(comments[1]).toStrictEqual(comments[0]);

    const requestOn = async (id: string, { method, path, body }: Api) => {
      const response = await bob.request(method, `/api/dioramas/${id}${path}`, body);
      return { status: response.status, body: await response.text() };
    };
    for (const { api, tool } of attempts.filter(hasApi)) {
      const onMissing = await requestOn(typeId("dio", missing), api);
      expect(onMissing.status, tool).toBe(404);
      await expect(requestOn(unreadable, api), tool).resolves.toStrictEqual(onMissing);
      await expect(requestOn(deleted, api), tool).resolves.toStrictEqual(onMissing);
    }
  });

  it("a commenter resolves their own threads, and is told why not others'", async () => {
    const { id } = await publishAs(alice, [personWith("commenter", bob.principal)]);
    const { comment_id: own } = await commentAs(bob, id);
    const { comment_id: others } = await commentAs(alice, id);

    const resolved = await callTool(bob.client, "resolve_comment", { comment_id: own });
    expect(resolved.isError).toBeFalsy();
    const refused = await callTool(bob.client, "resolve_comment", { comment_id: others });
    expect(firstText(refused)).toContain("needs the editor role");
    const response = await bob.request("PUT", `/api/comments/${others}/resolved`, {
      resolved: true,
    });
    expect(response.status).toBe(403);
  });

  it("an editor's version counts as someone else's to the owner, and resolves any thread", async () => {
    const { id, current_version: base } = await publishAs(alice, [
      personWith("editor", bob.principal),
    ]);
    const { comment_id: thread } = await commentAs(alice, id);
    await structured(publishedSchema, bob.client, "edit_diorama", {
      diorama_id: id,
      base_version_id: base.id,
      files: [{ path: "index.html", content: "<title>Bob's</title>" }],
      resolves: [thread],
    });

    const opened = await structured(dioramaWithFilesSchema, alice.client, "open_diorama", {
      diorama_id: id,
    });
    expect(opened.diorama.current_version.mine).toBe(false);
    const { threads } = await structured(modelCommentListSchema, alice.client, "list_comments", {
      diorama_id: id,
      unresolved_only: true,
    });
    expect(threads).toStrictEqual([]);
  });

  it("agents see that a thread's first comment was deleted, and nothing of its author", async () => {
    const { id } = await publishAs(alice, [personWith("commenter", bob.principal)]);
    const { comment_id: thread } = await commentAs(bob, id);
    await structured(commentIdSchema, alice.client, "reply_to_comment", {
      comment_id: thread,
      body: "Hello",
    });
    await callTool(bob.client, "view_comments_remove", { comment_id: thread });

    const { threads } = await structured(modelCommentListSchema, alice.client, "list_comments", {
      diorama_id: id,
    });
    expect(threads).toMatchObject([
      { id: thread, deleted: true, body: "", author: "an unknown person", mine: false },
    ]);
    expect(threads[0]?.replies).toHaveLength(1);
  });

  it("every reader sees who published each version, and only those who may publish restore one", async () => {
    const { id: diorama_id, current_version: first } = await publishAs(alice, [
      personWith("editor", bob.principal),
      personWith("commenter", carol.principal),
    ]);
    const { diorama } = await structured(publishedSchema, bob.client, "edit_diorama", {
      diorama_id,
      base_version_id: first.id,
      files: [{ path: "index.html", content: "<title>Bob's</title>" }],
    });
    const second = diorama.current_version;
    const reverting = { diorama_id, version_id: first.id, base_version_id: second.id };
    const restorePath = `/api/dioramas/${diorama_id}/versions/${first.id}/restore`;

    for (const role of ["viewer", "commenter"] as const) {
      await share(diorama_id, [
        personWith("editor", bob.principal),
        personWith(role, carol.principal),
      ]);
      const refused = await callTool(carol.client, "revert_to_version", reverting);
      expect(firstText(refused)).toContain(`your role on it is ${role}`);
      const response = await carol.request("POST", restorePath, { base_version_id: second.id });
      expect(response.status).toBe(403);
    }

    const newest = await structured(versionHistorySchema, carol.client, "list_versions", {
      diorama_id,
      limit: 1,
    });
    expect(newest).toMatchObject({
      current_version_id: second.id,
      versions: [{ id: second.id, number: 2, mine: false }],
      next_before: 2,
    });
    expect(newest.versions[0]?.publisher).toMatch(/^“.+”$/);
    const oldest = await carol.request(
      "GET",
      `/api/dioramas/${diorama_id}/versions/history?before=${newest.next_before}`,
    );
    const { versions, next_before } = versionHistorySchema.parse(await oldest.json());
    expect(versions.map(({ id }) => id)).toStrictEqual([first.id]);
    expect(next_before).toBeUndefined();

    const restored = await structured(revertedSchema, bob.client, "revert_to_version", reverting);
    expect(restored).toMatchObject({
      diorama: { current_version: { number: 3, mine: false } },
      page_data: "unchanged",
    });
    const stale = await bob.request("POST", restorePath, { base_version_id: second.id });
    expect(stale.status).toBe(409);
    const again = await bob.request("POST", restorePath.replace(first.id, second.id), {
      base_version_id: restored.diorama.current_version.id,
    });
    expect(again.status).toBe(200);

    const listed = await structured(versionHistorySchema, bob.client, "list_versions", {
      diorama_id,
    });
    expect(listed.versions.map(({ number, publisher }) => [number, publisher])).toStrictEqual([
      [4, "you"],
      [3, "you"],
      [2, "you"],
      [1, expect.stringMatching(/^“.+”$/)],
    ]);
  });

  it("data rules refuse by role, and name it", async () => {
    const { diorama } = await structured(dioramaWithFilesSchema, alice.client, "create_diorama", {
      content: page,
    });
    await share(diorama.id, [personWith("editor", bob.principal)]);
    const read = await callTool(bob.client, "read_data", { diorama_id: diorama.id, path: "a/b" });
    expect(firstText(read)).toContain("your role on the diorama is editor");
  });

  const loweredOrRemoved: [string, SharedRole | undefined, number, string][] = [
    ["removed", undefined, 404, "No such diorama"],
    ["lowered to viewer", "viewer", 403, "your role on it is viewer"],
  ];

  it.each(loweredOrRemoved)(
    "an editor who is %s after starting a draft can't go on with it or publish it",
    async (_, role, status, message) => {
      const { id, current_version: version } = await publishAs(alice, [
        personWith("editor", bob.principal),
      ]);
      const draft = await startDraft(bob, id);
      expect((await putFile(appFetch, draft, "a.css", "a{}")).status).toBe(201);

      await share(id, role === undefined ? [] : [personWith(role, bob.principal)]);

      expect((await putFile(appFetch, draft, "b.css", "b{}")).status).toBe(status);
      const published = await callTool(bob.client, "publish_draft", {
        draft_id: draft.draft_id,
      });
      expect(published.isError).toBe(true);
      expect(firstText(published)).toContain(message);
      const renewed = await callTool(bob.client, "start_draft", { draft_id: draft.draft_id });
      expect(firstText(renewed)).toContain(message);
      const { draft_id } = draft;
      const edited = await callTool(bob.client, "edit_draft", { draft_id, remove: ["a.css"] });
      expect(firstText(edited)).toContain(message);
      const read = await callTool(bob.client, "read_diorama_file", { draft_id });
      expect(firstText(read)).toContain(message);
      const opened = await structured(dioramaWithFilesSchema, alice.client, "open_diorama", {
        diorama_id: id,
      });
      expect(opened.diorama.current_version.id).toBe(version.id);
    },
  );

  it("removing someone ends their open shell and their cached images at once", async () => {
    const { id, current_version: version } = await publishAs(alice, [
      personWith("viewer", bob.principal),
    ]);
    const asImage = { "sec-fetch-dest": "image" };
    const thumbnail = thumbnailPath(id, version.id);
    const shown = await bob.request("GET", thumbnail, undefined, asImage);
    expect(shown.status).toBe(200);
    const watches = await Promise.all(
      ["versions", "comments"].map(async (topic) =>
        bob.request("GET", `/api/dioramas/${id}/${topic}/events`),
      ),
    );
    expect(watches.map(({ status }) => status)).toStrictEqual([200, 200]);

    await share(id, []);

    for (const text of await Promise.all(watches.map(async (response) => response.text()))) {
      expect(text).toContain("NOT_FOUND");
    }
    const cached = await bob.request("GET", thumbnail, undefined, {
      ...asImage,
      "if-none-match": shown.headers.get("etag") ?? "",
    });
    expect(cached.status).toBe(404);
  });

  it("an org admin has no access that isn't shared with them", async () => {
    const { id } = await publishAs(alice);
    await getDb().$client.query("update memberships set role = 'admin' where user_id = $1", [
      carol.principal.id,
    ]);
    const opened = await callTool(carol.client, "open_diorama", { diorama_id: id });
    expect(opened.isError).toBe(true);
  });

  const readSharing = async (id: string) =>
    dioramaSharingSchema.parse(await (await alice.request("GET", sharingPath(id))).json());
  const saveSharing = async (
    person: Person,
    id: string,
    base_version: number,
    entries: unknown[],
  ) => person.request("PUT", sharingPath(id), { base_version, entries });
  const findPeople = async (person: Person, id: string, emails: string[]) =>
    person.request("POST", `${sharingPath(id)}/find-people`, { emails });

  it("the owner finds a person by email, gives them a role, and they open it", async () => {
    const { id } = await publishAs(alice);
    const found = foundPeopleSchema.parse(
      await (await findPeople(alice, id, ["BOB@example.com"])).json(),
    );
    expect(
      found.matches.flatMap(({ people }) => people.map(({ user_id }) => user_id)),
    ).toStrictEqual([typeId("usr", bob.principal.id)]);
    const entries = [
      { subject: { kind: "person", user_id: typeId("usr", bob.principal.id) }, role: "editor" },
      { subject: { kind: "everyone" }, role: "viewer" },
    ];
    const saved = dioramaSharingSchema.parse(
      await (await saveSharing(alice, id, 0, entries)).json(),
    );
    await expect(readSharing(id)).resolves.toStrictEqual(saved);
    expect(saved.owner.email).toBe("alice@example.com");
    expect(saved.entries).toMatchObject(entries);
    const { diorama } = await structured(dioramaWithFilesSchema, bob.client, "open_diorama", {
      diorama_id: id,
    });
    expect(diorama.role).toBe("editor");
  });

  it("a save on an old version is refused with the current list, as is one with a stranger", async () => {
    const { id } = await publishAs(alice, [everyoneWith("viewer")]);
    const { version } = await readSharing(id);
    const conflict = await saveSharing(alice, id, version - 1, []);
    expect(conflict.status).toBe(409);
    await expect(conflict.json()).resolves.toMatchObject({ data: await readSharing(id) });
    const strangerId = typeId("usr", missing);
    const stranger = { subject: { kind: "person", user_id: strangerId }, role: "viewer" };
    const refused = await saveSharing(alice, id, version, [stranger]);
    expect(refused.status).toBe(422);
    await expect(refused.json()).resolves.toMatchObject({ data: { user_ids: [strangerId] } });
    expect((await readSharing(id)).version).toBe(version);
  });

  it("only the owner reads or changes who has access, from the app's own pages", async () => {
    const { id } = await publishAs(alice, [personWith("editor", bob.principal)]);
    const before = await readSharing(id);
    for (const [person, status] of [
      [bob, 403],
      [carol, 404],
    ] as const) {
      const refused = await Promise.all([
        person.request("GET", sharingPath(id)),
        saveSharing(person, id, before.version, []),
        findPeople(person, id, ["alice@example.com"]),
      ]);
      expect(refused.map((response) => response.status)).toStrictEqual([status, status, status]);
    }
    for (const site of ["cross-site", "same-site", "none"]) {
      const response = await alice.request(
        "PUT",
        sharingPath(id),
        { base_version: before.version, entries: [] },
        { "sec-fetch-site": site },
      );
      expect(response.status, site).toBe(403);
    }
    await expect(readSharing(id)).resolves.toStrictEqual(before);
  });

  const propose = async (id: string, args: Record<string, unknown>) =>
    structured(agentProposalSchema, alice.client, "propose_sharing", { diorama_id: id, ...args });

  const statusOf = async (person: Person, id: string, proposal: string) =>
    structured(agentProposalSchema, person.client, "check_sharing_proposal", {
      diorama_id: id,
      proposal_id: proposal,
    }).then(({ status }) => status);

  it("a proposal shares nothing until the owner approves it in the browser, once", async () => {
    const { id } = await publishAs(alice);
    const before = await readSharing(id);
    const proposed = await propose(id, {
      emails: ["bob@example.com"],
      everyone: true,
      suggested_role: "commenter",
    });
    expect(proposed).toMatchObject({ status: "pending" });
    expect(proposed.review_url).toContain(proposed.proposal_id);
    await expect(readSharing(id)).resolves.toStrictEqual(before);

    const path = `${sharingPath(id)}/proposals/${proposed.proposal_id}`;
    const shown = sharingProposalSchema.parse(await (await alice.request("GET", path)).json());
    expect(shown).toMatchObject({
      status: "pending",
      additions: [
        { to: { kind: "email", email: "bob@example.com" }, role: "commenter" },
        { to: { kind: "everyone" }, role: "commenter" },
      ],
    });
    expect((await bob.request("GET", path)).status).toBe(404);

    const approve = async (baseVersion: number) =>
      alice.request("PUT", sharingPath(id), {
        base_version: baseVersion,
        proposal_id: proposed.proposal_id,
        entries: [{ subject: { kind: "everyone" }, role: "viewer" }],
      });
    expect((await approve(before.version + 1)).status).toBe(409);
    await expect(statusOf(alice, id, proposed.proposal_id)).resolves.toBe("pending");
    expect((await approve(before.version)).status).toBe(200);
    await expect(statusOf(alice, id, proposed.proposal_id)).resolves.toBe("approved");
    const after = await readSharing(id);
    expect((await approve(after.version)).status).toBe(410);
    expect((await alice.request("DELETE", path)).status).toBe(410);
    await expect(readSharing(id)).resolves.toStrictEqual(after);
  });

  it("a denied or replaced proposal can't be approved", async () => {
    const { id } = await publishAs(alice);
    const { version } = await readSharing(id);
    const replaced = await propose(id, { everyone: true });
    const denied = await propose(id, { everyone: true, suggested_role: "commenter" });
    const pathOf = (proposal: string) => `${sharingPath(id)}/proposals/${proposal}`;
    expect((await alice.request("DELETE", pathOf(denied.proposal_id))).status).toBe(204);
    await expect(statusOf(alice, id, replaced.proposal_id)).resolves.toBe("ended");
    await expect(statusOf(alice, id, denied.proposal_id)).resolves.toBe("denied");
    for (const { proposal_id } of [replaced, denied]) {
      const response = await alice.request("PUT", sharingPath(id), {
        base_version: version,
        proposal_id,
        entries: [{ subject: { kind: "everyone" }, role: "viewer" }],
      });
      expect(response.status).toBe(410);
    }
    await expect(readSharing(id)).resolves.toMatchObject({ version, entries: [] });
  });

  it("only the owner's agents can propose, and never editors", async () => {
    const { id } = await publishAs(alice, [personWith("editor", bob.principal)]);
    const { proposal_id } = await propose(id, { everyone: true });
    for (const [name, args] of [
      ["propose_sharing", { everyone: true }],
      ["check_sharing_proposal", { proposal_id }],
    ] as const) {
      const refused = await callTool(bob.client, name, { diorama_id: id, ...args });
      expect(refused.isError, name).toBe(true);
    }
    const asEditor = await callTool(alice.client, "propose_sharing", {
      diorama_id: id,
      everyone: true,
      suggested_role: "editor",
    }).then(
      ({ isError }) => isError,
      () => true,
    );
    expect(asEditor).toBe(true);
  });

  it.each([
    { action: "accept", inBrowser: "denies", status: "denied" },
    { action: "decline", inBrowser: "denies", status: "denied" },
    { action: "decline", inBrowser: "does nothing", status: "pending" },
  ] as const)(
    "a client that opens links hears $status when the user answers $action and $inBrowser in the browser",
    async ({ action, inBrowser, status }) => {
      const { id } = await publishAs(alice);
      const client = await connect(alice.oauthClient, appFetch, {
        capabilities: { elicitation: { url: {} } },
        versionNegotiation: { mode: "auto" },
      });
      client.setRequestHandler("elicitation/create", async ({ params }) => {
        const { url } = z.object({ url: z.string() }).parse(params);
        if (inBrowser === "denies") {
          const proposal = url.slice(url.lastIndexOf("/") + 1);
          await alice.request("DELETE", `${sharingPath(id)}/proposals/${proposal}`);
        }
        return { action };
      });
      const heard = await structured(agentProposalSchema, client, "propose_sharing", {
        diorama_id: id,
        everyone: true,
      });
      await client.close();
      expect(heard.status).toBe(status);
    },
  );

  it("a client that accepts at once hears what the owner decides later in the browser", async () => {
    const { id, title } = await publishAs(alice);
    const { version } = await readSharing(id);
    const client = await connect(alice.oauthClient, appFetch, {
      capabilities: { elicitation: { url: {} } },
      versionNegotiation: { mode: "auto" },
    });
    const opened = Promise.withResolvers<{ message: string; url: string }>();
    client.setRequestHandler("elicitation/create", ({ params }) => {
      opened.resolve(z.object({ message: z.string(), url: z.string() }).parse(params));
      return { action: "accept" as const };
    });
    const heard = structured(agentProposalSchema, client, "propose_sharing", {
      diorama_id: id,
      everyone: true,
    });
    const { message, url } = await opened.promise;
    expect(message).toBe(`Share or deny access to “${title}”.`);
    const answeredEarly = await Promise.race([
      heard.then(() => true),
      setTimeout(Temporal.Duration.from({ milliseconds: 1500 }).total("milliseconds"), false),
    ]);
    expect(answeredEarly).toBe(false);

    const approved = await alice.request("PUT", sharingPath(id), {
      base_version: version,
      proposal_id: url.slice(url.lastIndexOf("/") + 1),
      entries: [{ subject: { kind: "everyone" }, role: "viewer" }],
    });
    expect(approved.status).toBe(200);
    await expect(heard).resolves.toMatchObject({ status: "approved" });
    await client.close();
  });

  describe("from chat", () => {
    type Prompt = { mode: string; message: string };
    type Answer = "accept" | "decline" | "cancel";
    let allowed: ReturnType<typeof createTestOAuthClient>;

    beforeAll(async () => {
      allowed = createTestOAuthClient();
      await signInToMcp(appFetch, allowed, "alice@example.com", undefined, {
        shares_from_chat: "on",
      });
    });

    beforeEach(async () => {
      await getDb().$client.query(
        "update sharing_proposals set created_at = created_at - interval '2 minutes'",
      );
    });

    const proposeFrom = async (
      oauthClient: typeof allowed,
      args: Record<string, unknown>,
      answer: (prompt: Prompt) => Answer,
      elicitation: { form?: Record<string, never>; url?: Record<string, never> } = {
        form: {},
        url: {},
      },
      chosen: { role?: string } = {},
    ) => {
      const prompts: Prompt[] = [];
      const client = await connect(oauthClient, appFetch, {
        capabilities: { elicitation },
        versionNegotiation: { mode: "auto" },
      });
      client.setRequestHandler("elicitation/create", ({ params }) => {
        const prompt = z
          .object({ mode: z.string().default("form"), message: z.string() })
          .parse(params);
        prompts.push(prompt);
        const action = answer(prompt);
        return action === "accept" && prompt.mode === "form"
          ? { action, content: chosen }
          : { action };
      });
      const heard = await structured(agentProposalSchema, client, "propose_sharing", args);
      await client.close();
      return { heard, prompts, modes: prompts.map(({ mode }) => mode) };
    };

    it.each([
      ["both kinds of prompt", { form: {}, url: {} }],
      ["prompts without saying which", {}],
    ])(
      "an allowed app that supports %s shares with the role the user picks",
      async (_, elicitation) => {
        const { id, title } = await publishAs(alice, [personWith("editor", carol.principal)]);
        const { heard, prompts } = await proposeFrom(
          allowed,
          {
            diorama_id: id,
            emails: ["bob@example.com", "carol@example.com"],
            everyone: true,
            suggested_role: "commenter",
          },
          () => "accept",
          elicitation,
          { role: "viewer" },
        );
        const { org_name, entries } = await readSharing(id);
        expect(prompts).toStrictEqual([
          {
            mode: "form",
            message: `Share “${title}” with bob@example.com, carol@example.com, and everyone at “${org_name}”? They can also see earlier versions and all comments.`,
          },
        ]);
        expect(heard).toMatchObject({
          status: "approved",
          message: "The user approved this with the viewer role.",
        });
        expect(
          entries.map(({ subject, role }) => [
            subject.kind === "person" ? subject.email : subject.kind,
            role,
          ]),
        ).toStrictEqual(
          expect.arrayContaining([
            ["bob@example.com", "viewer"],
            ["carol@example.com", "editor"],
            ["everyone", "viewer"],
          ]),
        );
        expect(entries).toHaveLength(3);
      },
    );

    it.each(["decline", "cancel"] as const)("a user who answers %s denies it", async (answer) => {
      const { id } = await publishAs(alice);
      const { heard } = await proposeFrom(
        allowed,
        { diorama_id: id, everyone: true },
        () => answer,
      );
      expect(heard.status).toBe("denied");
      expect((await readSharing(id)).entries).toStrictEqual([]);
    });

    it("shares with no more people than the owner can manage in the browser", async () => {
      const { id } = await publishAs(alice);
      await getDb().$client.query(
        `with people as (insert into users (name) select 'Crowd' from generate_series(1, $1) returning id),
          members as (insert into memberships (user_id, org_id, role) select id, $2, 'member' from people)
        select 1`,
        [maxSharingEntries, alice.principal.orgId],
      );
      await getDb().$client.query(
        `insert into diorama_access (diorama_id, org_id, subject, user_id, role)
        select $1, $2, 'person', id, 'viewer' from users where name = 'Crowd'`,
        [uuidFromTypeId(id), alice.principal.orgId],
      );
      const proposed = proposeFrom(allowed, { diorama_id: id, everyone: true }, () => "accept");
      await expect(proposed).rejects.toThrow("too many people");
      expect((await readSharing(id)).entries).toHaveLength(maxSharingEntries);
    });

    it("an email that isn't a member's goes to the browser, and shares nothing yet", async () => {
      const { id } = await publishAs(alice);
      const { heard, modes } = await proposeFrom(
        allowed,
        {
          diorama_id: id,
          emails: ["stranger@example.com"],
          everyone: true,
        },
        () => "decline",
      );
      expect(modes).toStrictEqual(["url"]);
      expect(heard.status).toBe("pending");
      expect((await readSharing(id)).entries).toStrictEqual([]);
    });

    const callWithAnswer = async (
      oauthClient: typeof allowed,
      args: Record<string, unknown>,
      answer: { key: string; proposal: string },
    ) =>
      appFetch(config.mcpUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${oauthClient.accessToken()}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": "tools/call",
          "mcp-name": "propose_sharing",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "propose_sharing",
            arguments: args,
            inputResponses: { [answer.key]: { action: "accept", content: {} } },
            requestState: answer.proposal,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": { name: "forger", version: "0.0.0" },
              "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {}, url: {} } },
            },
          },
        }),
      });

    it("an app without the permission is sent to the browser, even if it claims an approval", async () => {
      const { id } = await publishAs(alice);
      const args = { diorama_id: id, everyone: true };
      const { heard, modes } = await proposeFrom(alice.oauthClient, args, () => "decline");
      expect(modes).toStrictEqual(["url"]);

      const forged = await callWithAnswer(alice.oauthClient, args, {
        key: "approve",
        proposal: heard.proposal_id,
      });
      expect(forged.status).toBe(200);
      await expect(forged.text()).resolves.toContain("couldn’t be shared from the chat");
      expect((await readSharing(id)).entries).toStrictEqual([]);
    });

    it("opening the link approves nothing, also for an allowed app", async () => {
      const { id } = await publishAs(alice);
      const args = { diorama_id: id, everyone: true };
      const client = await connect(allowed, appFetch);
      const { proposal_id } = await structured(
        agentProposalSchema,
        client,
        "propose_sharing",
        args,
      );
      const opened = callWithAnswer(allowed, args, { key: "review", proposal: proposal_id });
      await setTimeout(Temporal.Duration.from({ seconds: 2 }).total("milliseconds"));
      await expect(
        structured(agentProposalSchema, client, "check_sharing_proposal", {
          diorama_id: id,
          proposal_id,
        }),
      ).resolves.toMatchObject({ status: "pending" });
      expect((await readSharing(id)).entries).toStrictEqual([]);

      const answered = await callWithAnswer(allowed, args, {
        key: "approve",
        proposal: proposal_id,
      });
      await expect(answered.text()).resolves.toContain("approved");
      await expect((await opened).text()).resolves.toContain("approved");
      const again = await callWithAnswer(allowed, args, { key: "approve", proposal: proposal_id });
      await expect(again.text()).resolves.toContain("approved");
      expect((await readSharing(id)).entries).toHaveLength(1);
      await client.close();
    });

    it("the permission lasts when the app refreshes its access", async () => {
      const refreshed = await requestRefresh(
        appFetch,
        allowed.clientId() ?? "",
        allowed.refreshToken() ?? "",
      );
      const tokens = z
        .object({ access_token: z.string(), refresh_token: z.string(), token_type: z.string() })
        .parse(await refreshed.json());
      await allowed.provider.saveTokens(tokens);
      const { id } = await publishAs(alice);
      const { heard, modes } = await proposeFrom(
        allowed,
        { diorama_id: id, everyone: true },
        () => "accept",
      );
      expect(modes).toStrictEqual(["form"]);
      expect(heard.status).toBe("approved");
    });
  });

  it("MCP can only propose sharing: no other tool reaches it, nor does its token", async () => {
    const { id } = await publishAs(alice, [personWith("viewer", bob.principal)]);
    const before = await readSharing(id);

    const { tools } = await alice.client.listTools();
    const names = tools.map(({ name }) => name);
    expect(names).toContain("view_dioramas_versions");
    expect(names.filter((name) => /shar|access|leave|people/i.test(name))).toStrictEqual([
      "propose_sharing",
      "check_sharing_proposal",
    ]);
    const input = {
      diorama_id: id,
      base_version: before.version,
      entries: [],
      emails: ["bob@example.com"],
    };
    for (const procedure of Object.keys(apiContract.sharing)) {
      const name = `view_sharing_${procedure.replaceAll(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;
      const outcome = await callTool(alice.client, name, input).then(
        ({ isError }) => isError,
        () => true,
      );
      expect(outcome, name).toBe(true);
    }

    const { authorization } = await startDraft(alice, id);
    for (const credentials of [`Bearer ${alice.oauthClient.accessToken()}`, authorization]) {
      const response = await appFetch(new URL(sharingPath(id), config.publicUrl), {
        method: "PUT",
        headers: {
          authorization: credentials,
          "content-type": "application/json",
          "sec-fetch-site": "same-origin",
        },
        body: JSON.stringify({ base_version: before.version, entries: [] }),
      });
      expect(response.status).toBe(401);
    }
    await expect(readSharing(id)).resolves.toStrictEqual(before);
  });

  it("someone leaves, and keeps only what everyone has", async () => {
    const { id } = await publishAs(alice, [
      personWith("editor", bob.principal),
      personWith("viewer", carol.principal),
    ]);
    const leave = async (person: Person) =>
      (await person.request("DELETE", `${sharingPath(id)}/me`)).status;
    await expect(leave(bob)).resolves.toBe(204);
    await expect(leave(bob)).resolves.toBe(404);
    expect((await readSharing(id)).entries).toMatchObject([
      { subject: { user_id: typeId("usr", carol.principal.id) } },
    ]);

    await share(id, [everyoneWith("viewer"), personWith("editor", bob.principal)]);
    await expect(leave(bob)).resolves.toBe(204);
    await expect(leave(bob)).resolves.toBe(204);
    const { diorama } = await structured(dioramaWithFilesSchema, bob.client, "open_diorama", {
      diorama_id: id,
    });
    expect(diorama).toMatchObject({ role: "viewer", visibility: "everyone" });
    expect(diorama.shared_with_you).toBeUndefined();
  });

  it("tools say how a diorama is shared, without anyone's email or the list", async () => {
    const { id } = await publishAs(alice, [
      personWith("commenter", bob.principal),
      personWith("viewer", carol.principal),
    ]);
    const open = async ({ client }: Person) =>
      (await structured(dioramaWithFilesSchema, client, "open_diorama", { diorama_id: id }))
        .diorama;
    const mine = await open(alice);
    expect(mine).toMatchObject({ role: "owner", owner: "you", visibility: "people" });
    expect(mine.share_url).toBe(`${mine.url}#_diorama/share`);
    const shared = await open(bob);
    expect(shared).toMatchObject({
      role: "commenter",
      owner: "“Alice”",
      visibility: "people",
      shared_with_you: true,
    });
    expect(shared.share_url).toBeUndefined();

    const listed = await structured(listDioramasOutputSchema, bob.client, "list_dioramas", {
      scope: "shared",
    });
    expect(listed.dioramas.find((diorama) => diorama.id === id)).toMatchObject({
      role: "commenter",
      owner: "“Alice”",
      visibility: "people",
      shared_with_you: true,
      current_version: { mine: false },
    });
    const told = JSON.stringify([
      await callTool(alice.client, "open_diorama", { diorama_id: id }),
      await callTool(bob.client, "open_diorama", { diorama_id: id }),
      listed,
    ]);
    expect(told).not.toContain("@example.com");
    for (const { principal } of [bob, carol]) {
      expect(told).not.toContain(principal.id);
      expect(told).not.toContain(typeId("usr", principal.id));
    }
  });
});
