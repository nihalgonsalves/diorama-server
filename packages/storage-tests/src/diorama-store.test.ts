import type { OrgMember, Principal } from "@diorama-server/core/auth/principal";
import { createContentReader } from "@diorama-server/core/content/content-access";
import { locationOf } from "@diorama-server/core/content/file-store";
import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { utf8 } from "@diorama-server/core/crypto/encoding";
import { hashSecret } from "@diorama-server/core/crypto/secrets";
import { purgeAfterRetention } from "@diorama-server/core/dioramas/deleted-retention";
import type { DeletedDiorama } from "@diorama-server/core/dioramas/diorama-store";
import type { Draft } from "@diorama-server/core/dioramas/draft-store";
import { deleteAbandonedFiles } from "@diorama-server/core/dioramas/file-deletions";
import type { ThumbnailChange } from "@diorama-server/core/dioramas/uploaded-thumbnail";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import {
  accessTo,
  createMemoryFileStore,
  createTestGrant,
  createTestOrg,
  createTestServices,
  expireDraft,
  nextMillisecond,
  reserveLongAgo,
  sessionGrant,
  signInTestMember,
} from "@diorama-server/core/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const uploadTo = ({ draft, token }: { draft: Draft; token: string }) => ({
  ...draft,
  tokenHash: hashSecret(token),
});

const html = (text: string) =>
  new TextEncoder().encode(`<!doctype html><title>${text}</title><p>${text}</p>`);
const jpeg = (last: number) => Uint8Array.of(0xff, 0xd8, 0xff, last);
const page = (text: string) => [{ path: "index.html", content: html(text) }];

const manifestWith = (settings: object) => ({
  path: "diorama.json",
  content: new TextEncoder().encode(JSON.stringify({ version: 1, ...settings })),
});
const manifest = (rules: unknown[]) => manifestWith({ data: { rules } });

const countedFiles = async (dioramaId: string) =>
  (await storage().rows.find("storedFiles", { dioramaId })).length;

const setStoredSize = async (dioramaId: string, size: number) =>
  storage().rows.update("storedFiles", { dioramaId }, { size });

const requestDeletionLongAgo = async (dioramaId: string) =>
  storage().rows.update(
    "dioramaFilesToDelete",
    { dioramaId },
    { requestedAt: Temporal.Now.instant().subtract({ hours: 1 }) },
  );

describe("dioramas", () => {
  const files = createMemoryFileStore();
  let alice: OrgMember;
  let bob: OrgMember;
  const service = (principal: Principal, dioramas = storage().dioramas) =>
    createTestServices({ ...storage(), dioramas }, files.store).dioramasFor(principal);

  const publishNew = async (principal: Principal, title: string) => {
    const result = await service(principal).create({ files: page(title) });
    if (result.outcome !== "published") throw new Error(`Publishing failed: ${result.outcome}`);
    return result.diorama;
  };

  beforeAll(async () => {
    const orgId = await createTestOrg(storage());
    alice = await signInTestMember(storage(), orgId, { subject: "alice" });
    bob = await signInTestMember(storage(), orgId, { subject: "bob" });
  });

  it("an uploaded thumbnail replaces the one before it, but never an author's file", async () => {
    const created = await service(alice).create({
      files: [
        {
          path: "index.html",
          content: utf8.encode('<title>T</title><meta property="og:image" content="cover.svg">'),
        },
        { path: "cover.svg", content: utf8.encode("<svg/>") },
      ],
    });
    if (created.outcome !== "published") throw new Error(created.outcome);
    const dioramaId = created.diorama.id;
    const update = async (thumbnail?: ThumbnailChange) => {
      const updated = await service(alice).updateDetails({
        dioramaId,
        title: "T",
        description: "",
        thumbnail,
      });
      if (updated.outcome !== "published") throw new Error(updated.outcome);
      return {
        thumbnail: updated.diorama.currentVersion.thumbnailPath,
        paths: updated.files.map(({ path }) => path).toSorted(),
      };
    };

    const first = await update({ type: "replace", jpeg: jpeg(1) });
    expect(first.thumbnail).toMatch(/^og-image-[0-9a-f]{16}\.jpg$/);
    expect(first.paths).toStrictEqual(["cover.svg", "index.html", first.thumbnail]);
    await expect(update()).resolves.toStrictEqual(first);
    await expect(update({ type: "replace", jpeg: jpeg(1) })).resolves.toStrictEqual(first);

    const second = await update({ type: "replace", jpeg: jpeg(2) });
    expect(second.thumbnail).not.toBe(first.thumbnail);
    expect(second.paths).toStrictEqual(["cover.svg", "index.html", second.thumbnail]);

    await expect(update({ type: "remove" })).resolves.toStrictEqual({
      thumbnail: undefined,
      paths: ["cover.svg", "index.html"],
    });
    await expect(
      service(alice).updateDetails({
        dioramaId,
        title: "T",
        description: "",
        thumbnail: { type: "replace", jpeg: utf8.encode("<svg/>") },
      }),
    ).resolves.toMatchObject({ outcome: "invalid" });
  });

  it("removing an uploaded thumbnail keeps its file if the page shows it too", async () => {
    const dioramaId = (await publishNew(alice, "Shown")).id;
    const details = { dioramaId, title: "Shown", description: "" };
    const uploaded = await service(alice).updateDetails({
      ...details,
      thumbnail: { type: "replace", jpeg: jpeg(1) },
    });
    if (uploaded.outcome !== "published") throw new Error(uploaded.outcome);
    const { id: baseVersionId, thumbnailPath = "" } = uploaded.diorama.currentVersion;
    await service(alice).publishChanges({
      dioramaId,
      baseVersionId,
      edits: [{ path: "index.html", oldText: "<p>", newText: `<img src="${thumbnailPath}"><p>` }],
    });
    const removed = await service(alice).updateDetails({
      ...details,
      thumbnail: { type: "remove" },
    });
    if (removed.outcome !== "published") throw new Error(removed.outcome);
    expect(removed.diorama.currentVersion.thumbnailPath).toBeUndefined();
    expect(removed.files.map(({ path }) => path)).toContain(thumbnailPath);
  });

  it("each version takes its title, description and thumbnail from its index.html", async () => {
    const created = await service(alice).create({
      files: [
        {
          path: "index.html",
          content: new TextEncoder().encode(
            '<title> Sales\n report </title><meta name="description" content="By region"><meta property="og:image" content="./img/cover.svg?v=2">',
          ),
        },
        {
          path: "img/cover.svg",
          content: new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"),
        },
        { path: "site.css", content: new TextEncoder().encode("") },
      ],
    });
    expect(created).toMatchObject({
      outcome: "published",
      diorama: {
        currentVersion: {
          title: "Sales report",
          description: "By region",
          thumbnailPath: "img/cover.svg",
        },
      },
      warnings: [],
    });
    if (created.outcome !== "published") return;

    const unchangedPage = await service(alice).publishChanges({
      dioramaId: created.diorama.id,
      baseVersionId: created.diorama.currentVersion.id,
      files: [{ path: "site.css", content: new TextEncoder().encode("p{}") }],
    });
    expect(unchangedPage).toMatchObject({
      outcome: "published",
      diorama: { currentVersion: { number: 2, title: "Sales report", description: "By region" } },
    });
    if (unchangedPage.outcome !== "published") return;

    const coverRemoved = await service(alice).publishChanges({
      dioramaId: created.diorama.id,
      baseVersionId: unchangedPage.diorama.currentVersion.id,
      remove: ["img/cover.svg"],
    });
    expect(coverRemoved).toMatchObject({
      outcome: "published",
      diorama: { currentVersion: { title: "Sales report", thumbnailPath: undefined } },
      warnings: [expect.stringContaining("og:image isn't a file")],
    });
    await expect(service(alice).open(created.diorama.id)).resolves.toMatchObject({
      diorama: { currentVersion: { number: 3, thumbnailPath: undefined } },
    });
  });

  it("page data follows the current version's manifest, and a bad manifest publishes nothing", async () => {
    const votes = [{ path: "votes", read: "viewer", write: "commenter" }];
    const created = await service(alice).create({
      files: [...page("Poll"), manifest(votes)],
    });
    if (created.outcome !== "published") throw new Error(created.outcome);
    const { diorama } = created;

    const grant = await sessionGrant(storage(), alice, diorama);
    const reader = createContentReader({
      content: storage().content,
      files: files.store,
    });
    await expect(reader.dataAccess(grant, grant)).resolves.toMatchObject({
      dioramaId: diorama.id,
      diorama: { dataRules: votes },
      principal: { id: alice.id },
      role: "owner",
    });
    await expect(reader.dataAccess({ ...grant, userId: bob.id }, grant)).resolves.toBeUndefined();

    const replacing = { dioramaId: diorama.id, baseVersionId: diorama.currentVersion.id };
    const refused = await service(alice).publishChanges({
      ...replacing,
      files: [manifest([{ path: "votes", read: "everyone" }])],
    });
    expect(refused.outcome === "invalid" && refused.message).toMatch(/^diorama\.json: /);
    await expect(
      service(alice).publishChanges({ ...replacing, remove: ["diorama.json"] }),
    ).resolves.toMatchObject({ outcome: "published" });
    // The grant still shows the first version; data follows the current one.
    await expect(reader.dataAccess(grant, grant)).resolves.toMatchObject({
      diorama: { dataRules: [] },
    });
  });

  it("refuses a diorama.json over 64 KiB before parsing it", async () => {
    const padding = Array.from({ length: 20_000 }, () => ({ a: 0 }));
    const text = `{"version":${JSON.stringify(padding)},"version":1}`;
    const refused = await service(alice).create({
      files: [...page("Slow"), { path: "diorama.json", content: new TextEncoder().encode(text) }],
    });
    expect(refused.outcome === "invalid" && refused.message).toContain("larger than 64 KiB");
  });

  it("installs under its title, and with the default icon if it names one that it can't use", async () => {
    const created = await service(alice).create({
      files: [
        ...page("Chores"),
        manifestWith({ app: { short_name: "To do", icon: "missing.svg" } }),
      ],
    });
    if (created.outcome !== "published") throw new Error(created.outcome);
    expect(created.warnings).toContainEqual(expect.stringContaining("app.icon"));

    const grant = {
      ...(await sessionGrant(storage(), alice, created.diorama)),
      frameAncestors: undefined,
    };
    const reader = createContentReader({ content: storage().content, files: files.store });
    const ownHost = { kind: "diorama" as const, dioramaId: created.diorama.id };
    await expect(reader.installableApp(grant, ownHost)).resolves.toStrictEqual({
      name: "Chores",
      settings: { short_name: "To do", icon: "missing.svg" },
      icon: undefined,
    });
    await expect(
      reader.installableApp({ ...grant, userId: bob.id }, ownHost),
    ).resolves.toBeUndefined();
  });

  it("restoring publishes an old version's files, details and data rules as a new version", async () => {
    const votes = [{ path: "votes", read: "viewer", write: "commenter" }];
    const created = await service(alice).create({
      files: [
        {
          path: "index.html",
          content: new TextEncoder().encode(
            '<title>First</title><meta name="description" content="As it was"><meta property="og:image" content="cover.svg">',
          ),
        },
        { path: "cover.svg", content: new TextEncoder().encode("<svg/>") },
        manifest(votes),
      ],
    });
    if (created.outcome !== "published") throw new Error(created.outcome);
    const { id: dioramaId, currentVersion: first } = created.diorama;
    const replaced = await service(alice).publishChanges({
      dioramaId,
      baseVersionId: first.id,
      files: page("Second"),
      remove: ["diorama.json", "cover.svg"],
    });
    if (replaced.outcome !== "published") throw new Error(replaced.outcome);
    const second = replaced.diorama.currentVersion;
    const putsBefore = files.puts.length;

    const restored = await service(alice).restoreVersion({
      dioramaId,
      versionId: first.id,
      baseVersionId: second.id,
    });
    expect(restored).toMatchObject({
      outcome: "published",
      diorama: {
        currentVersion: {
          number: 3,
          title: "First",
          description: "As it was",
          thumbnailPath: "cover.svg",
        },
      },
    });
    expect(files.puts).toHaveLength(putsBefore);
    const [current, original] = await Promise.all([
      service(alice).open(dioramaId),
      service(alice).open(dioramaId, first.id),
    ]);
    expect(current?.version.id).not.toBe(first.id);
    expect(current?.files).toStrictEqual(original?.files);
    const store = storage().dioramas;
    await expect(store.getDataRules(dioramaId, alice)).resolves.toMatchObject({
      dataRules: votes,
    });

    await expect(
      service(alice).restoreVersion({
        dioramaId,
        versionId: first.id,
        baseVersionId: second.id,
      }),
    ).resolves.toStrictEqual({ outcome: "conflict", currentVersionId: current?.version.id });
  });

  it("restoring refuses the current version, and another diorama's versions, which don't open either", async () => {
    const created = await publishNew(alice, "Mine");
    const other = await publishNew(alice, "Other");
    for (const versionId of [created.currentVersion.id, other.currentVersion.id]) {
      await expect(
        service(alice).restoreVersion({
          dioramaId: created.id,
          versionId,
          baseVersionId: created.currentVersion.id,
        }),
      ).resolves.toMatchObject({ outcome: "invalid" });
    }
    await expect(service(alice).open(created.id, other.currentVersion.id)).resolves.toBeUndefined();
    const opened = await service(alice).open(created.id);
    expect(opened?.version.id).toBe(created.currentVersion.id);
  });

  it("of two publishes from the same base, exactly one wins", async () => {
    const created = await publishNew(alice, "Race");
    // Bypasses the service's early check, so both reach the conditional update.
    const store = storage().dioramas;
    const results = await Promise.all(
      ["a", "b"].map(async (text) =>
        store.publishVersion(accessTo(alice, "publish", created), {
          baseVersionId: created.currentVersion.id,
          page: { title: text },
          dataRules: [],
          files: [{ path: "index.html", sha256: text, size: 1, contentType: "text/html" }],
          resolves: undefined,
        }),
      ),
    );
    expect(results.map((result) => result.outcome).toSorted()).toStrictEqual([
      "conflict",
      "published",
    ]);
  });

  it("a new version uploads only content the diorama doesn't hold yet", async () => {
    const created = await publishNew(alice, "Files");
    const putsBefore = files.puts.length;
    await service(alice).publishChanges({
      dioramaId: created.id,
      baseVersionId: created.currentVersion.id,
      files: [...page("Files"), { path: "css/site.css", content: new TextEncoder().encode("p{}") }],
    });

    expect(files.puts.slice(putsBefore)).toHaveLength(1);
    const opened = await service(alice).open(created.id);
    expect(opened?.files.map((file) => [file.path, file.contentType])).toStrictEqual([
      ["css/site.css", "text/css; charset=utf-8"],
      ["index.html", "text/html; charset=utf-8"],
    ]);
  });

  it("edits replace unique text in the files they name and keep the others", async () => {
    const created = await publishNew(alice, "Editable");
    const base = created.currentVersion.id;
    await service(alice).publishChanges({
      dioramaId: created.id,
      baseVersionId: base,
      files: [
        {
          path: "index.html",
          content: new TextEncoder().encode("\uFEFF<h1>Q3</h1><p>Q3 total</p>"),
        },
        { path: "logo.png", content: new Uint8Array([0x89, 0x50]) },
        { path: "site.css", content: new TextEncoder().encode("h1 { color: red }") },
      ],
    });
    const current = await service(alice).open(created.id);
    const currentId = current?.diorama.currentVersion.id ?? "";

    const edit = async (edits: { oldText: string; newText: string; path?: string }[]) =>
      service(alice).publishChanges({
        dioramaId: created.id,
        baseVersionId: currentId,
        edits: edits.map(({ path = "index.html", ...change }) => ({ ...change, path })),
      });

    const refusalOf = async (edits: Parameters<typeof edit>[0]) => {
      const result = await edit(edits);
      return result.outcome === "invalid" ? result.message : result.outcome;
    };
    await expect(refusalOf([{ oldText: "Q3", newText: "Q4" }])).resolves.toContain(
      "edits[0].old_text occurs more than once in index.html",
    );
    await expect(
      refusalOf([
        { oldText: "<h1>Q3", newText: "<h1>Q4" },
        { oldText: "<h1>Q3", newText: "<h1>Q5" },
      ]),
    ).resolves.toContain("edits[1].old_text was not found in index.html");
    await expect(refusalOf([{ oldText: "x", newText: "y", path: "logo.png" }])).resolves.toContain(
      "logo.png is image/png",
    );
    await expect(
      refusalOf([
        { oldText: "<h1>Q3", newText: "<h1>Q4" },
        { oldText: "blue", newText: "green", path: "site.css" },
      ]),
    ).resolves.toContain("edits[1].old_text was not found in site.css");

    const edited = await edit([
      { oldText: "<h1>Q3", newText: "<h1>Q4" },
      { oldText: "red", newText: "blue", path: "site.css" },
      { oldText: "Q3 total", newText: "Q4 total" },
    ]);
    if (edited.outcome !== "published") throw new Error(`Editing failed: ${edited.outcome}`);
    expect(edited).toMatchObject({
      diorama: { currentVersion: { number: 3 } },
      changedPaths: ["index.html", "site.css"],
      removedPaths: [],
    });
    expect(edited.files.map((file) => file.path).toSorted()).toStrictEqual([
      "index.html",
      "logo.png",
      "site.css",
    ]);

    const read = await service(alice).readTextFile(created.id, "index.html");
    expect(read.outcome === "read" && read.text).toBe("\uFEFF<h1>Q4</h1><p>Q4 total</p>");
    await expect(edit([{ oldText: "Q4 total", newText: "Q5" }])).resolves.toMatchObject({
      outcome: "conflict",
    });
  });

  it("a version needs an index.html and unique paths", async () => {
    const css = { path: "site.css", content: new TextEncoder().encode("") };
    await expect(service(alice).create({ files: [css] })).resolves.toMatchObject({
      outcome: "invalid",
    });
    await expect(
      service(alice).create({ files: [...page("a"), ...page("b")] }),
    ).resolves.toMatchObject({ outcome: "invalid" });
  });

  it("searching finds every word in current titles and descriptions, ignoring case", async () => {
    const owner = await signInTestMember(storage(), alice.orgId, { subject: "searcher" });
    const publishPage = async (title: string, description: string) => {
      const content = new TextEncoder().encode(
        `<!doctype html><title>${title}</title><meta name="description" content="${description}">`,
      );
      await nextMillisecond();
      const result = await service(owner).create({ files: [{ path: "index.html", content }] });
      if (result.outcome !== "published") throw new Error(`Publishing failed: ${result.outcome}`);
      return result.diorama;
    };
    await publishPage("Quarterly report", "Revenue by region");
    await publishPage("Recipe collection", "Soups and quarterly specials");
    await publishPage("100% done", "A progress bar");
    const renamed = await publishPage("Old name", "Nothing to see");
    await nextMillisecond();
    await service(owner).publishChanges({
      dioramaId: renamed.id,
      baseVersionId: renamed.currentVersion.id,
      files: page("Revenue forecast"),
    });

    const search = async (query: string, limit = 10) => {
      const titles: string[] = [];
      let next: { query: string } | { cursor: string } | undefined = { query };
      while (next) {
        const listed = await service(owner).list({ limit, ...next });
        if (listed.outcome !== "listed") throw new Error("Listing failed");
        titles.push(...listed.dioramas.map((diorama) => diorama.currentVersion.title ?? ""));
        next = listed.nextCursor === undefined ? undefined : { cursor: listed.nextCursor };
      }
      return titles;
    };

    await expect(search("QUARTERLY")).resolves.toStrictEqual([
      "Recipe collection",
      "Quarterly report",
    ]);
    await expect(search("revenue  region ")).resolves.toStrictEqual(["Quarterly report"]);
    await expect(search("revenue", 1)).resolves.toStrictEqual([
      "Revenue forecast",
      "Quarterly report",
    ]);
    await expect(search("old name")).resolves.toStrictEqual([]);
    await expect(search("0%")).resolves.toStrictEqual(["100% done"]);
    await expect(search("_")).resolves.toStrictEqual([]);

    const manyWords = Array.from({ length: 60 }, (_, index) => String(index + 10)).join(" ");
    await publishPage("Numbers", manyWords);
    await publishPage("More numbers", manyWords);
    await expect(search(manyWords, 1)).resolves.toStrictEqual(["More numbers", "Numbers"]);
    await expect(search(`${manyWords} missing`)).resolves.toStrictEqual([]);

    const first = await service(owner).list({ limit: 1, query: " revenue  revenue " });
    if (first.outcome !== "listed") throw new Error("Listing failed");
    expect(first.query).toBe("revenue");
    await expect(
      service(owner).list({ limit: 1, cursor: first.nextCursor, query: "revenue" }),
    ).resolves.toMatchObject({ outcome: "listed", query: "revenue" });
    await expect(
      service(owner).list({ limit: 1, cursor: first.nextCursor, query: "quarterly" }),
    ).resolves.toMatchObject({ outcome: "invalid" });
    await expect(service(owner).list({ limit: 1, cursor: "not-a-cursor" })).resolves.toMatchObject({
      outcome: "invalid",
    });
    await expect(service(bob).list({ limit: 10, query: "quarterly" })).resolves.toMatchObject({
      dioramas: [],
    });
  });

  it("version watches see each publish, and nothing once it's deleted or not theirs", async ({
    onTestFinished,
  }) => {
    const created = await publishNew(alice, "Watched");
    const seen: (number[] | undefined)[] = [];
    const watching = service(alice).watchVersions(created.id, {
      onVersions: (viewed) => {
        seen.push(viewed?.versions.map((version) => version.number));
      },
      onError: (error) => {
        throw error;
      },
    });
    onTestFinished(async () => watching[Symbol.asyncDispose]());
    await vi.waitFor(() => {
      expect(seen.at(-1)).toStrictEqual([1]);
    });

    await service(alice).publishChanges({
      dioramaId: created.id,
      baseVersionId: created.currentVersion.id,
      files: page("Watched v2"),
    });
    await vi.waitFor(() => {
      expect(seen.at(-1)).toStrictEqual([2, 1]);
    });
    await service(alice).delete(created.id);
    await vi.waitFor(() => {
      expect(seen.at(-1)).toBeUndefined();
    });

    const other = await publishNew(alice, "Not Bob's");
    const refused = Promise.withResolvers<unknown>();
    const bobWatching = service(bob).watchVersions(other.id, {
      onVersions: refused.resolve,
      onError: refused.reject,
    });
    onTestFinished(async () => bobWatching[Symbol.asyncDispose]());
    await expect(refused.promise).resolves.toBeUndefined();
  });

  it("a deleted diorama is missing everywhere, and can't be published or drafted", async () => {
    const created = await service(alice).create({
      files: [
        {
          path: "index.html",
          content: new TextEncoder().encode(
            '<title>Doomed</title><meta property="og:image" content="cover.svg">',
          ),
        },
        {
          path: "cover.svg",
          content: new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"),
        },
      ],
    });
    if (created.outcome !== "published") throw new Error(created.outcome);
    const { diorama } = created;
    const { id } = diorama;
    const versionId = diorama.currentVersion.id;
    await service(alice).setPinned(id, true);

    const grant = await sessionGrant(storage(), alice, diorama);
    const host = { kind: "version" as const, dioramaId: id, versionId };
    const reader = createContentReader({
      content: storage().contentServer.content,
      files: files.store,
    });
    await expect(reader.resolve(grant, host, "index.html")).resolves.toBeDefined();
    await expect(service(alice).thumbnail(id, versionId)).resolves.toBeDefined();

    const oauthGrantId = await createTestGrant(storage(), alice);
    const started = await service(alice).startDraft({
      oauthGrantId,
      dioramaId: id,
      empty: false,
    });
    if (started.outcome !== "started") throw new Error(started.outcome);

    await expect(service(alice).delete(id)).resolves.toStrictEqual({ outcome: "deleted" });
    await expect(service(alice).delete(id)).resolves.toStrictEqual({ outcome: "not-found" });

    await expect(service(alice).open(id)).resolves.toBeUndefined();
    await expect(service(alice).view(id)).resolves.toBeUndefined();
    await expect(service(alice).thumbnail(id, versionId)).resolves.toBeUndefined();
    await expect(service(alice).archive(id, versionId)).resolves.toBeUndefined();
    await expect(service(alice).setArchived(id, true)).resolves.toStrictEqual({
      outcome: "not-found",
    });
    const listed = await service(alice).list({ limit: 100 });
    expect(listed.outcome === "listed" && listed.dioramas.map((each) => each.id)).not.toContain(id);
    expect(
      listed.outcome === "listed" && listed.pinnedDioramas?.map((each) => each.id),
    ).not.toContain(id);

    await expect(reader.resolve(grant, host, "index.html")).resolves.toBeUndefined();
    await expect(reader.currentVersionId(grant, host)).resolves.toBeUndefined();
    await expect(reader.dataAccess(grant, host)).resolves.toBeUndefined();

    await expect(
      service(alice).publishChanges({
        dioramaId: id,
        baseVersionId: versionId,
        files: page("Back"),
      }),
    ).resolves.toStrictEqual({ outcome: "not-found" });
    await expect(
      service(alice).startDraft({ oauthGrantId, dioramaId: id, empty: false }),
    ).resolves.toStrictEqual({ outcome: "not-found" });
    await expect(
      service(alice).putDraftFile(uploadTo(started), {
        path: "index.html",
        sha256: "00".repeat(32),
        size: 1,
        body: ReadableStream.from([new Uint8Array(1)]),
      }),
    ).resolves.toStrictEqual({ outcome: "not-found" });
    await expect(
      service(alice).publishDraft({ oauthGrantId, draftId: started.draft.id }),
    ).resolves.toStrictEqual({ outcome: "not-found" });
  });

  const deletedBy = async (person: Principal, limit = 100) => {
    const found: DeletedDiorama[] = [];
    let cursor: string | undefined;
    do {
      const listed = await service(person).listDeleted({ limit, cursor });
      if (listed.outcome !== "listed") throw new Error(listed.outcome);
      found.push(...listed.dioramas);
      cursor = listed.nextCursor;
    } while (cursor !== undefined);
    return found;
  };

  it("pages through deleted dioramas in one order, each once", async () => {
    const deletedAt = Temporal.Now.instant();
    const deleted: string[] = [];
    for (const title of ["One", "Two", "Three"]) {
      const { id } = await publishNew(alice, title);
      await service(alice).delete(id);
      await storage().rows.update("dioramas", { id }, { deletedAt });
      deleted.push(id);
    }
    const inOnePage = (await deletedBy(alice)).map(({ id }) => id);
    expect(inOnePage).toStrictEqual(expect.arrayContaining(deleted));
    expect((await deletedBy(alice, 1)).map(({ id }) => id)).toStrictEqual(inOnePage);
    expect((await deletedBy(alice, 2)).map(({ id }) => id)).toStrictEqual(inOnePage);
    await expect(
      service(alice).listDeleted({ limit: 1, cursor: "not-a-cursor" }),
    ).resolves.toMatchObject({ outcome: "invalid" });
  });

  it("the owner lists and restores deleted dioramas, or purges them with their files", async () => {
    const restored = await publishNew(alice, "Restored");
    const purged = await publishNew(alice, "Purged");
    await service(alice).setArchived(restored.id, true);
    await service(alice).setPinned(restored.id, true);
    await expect(service(alice).restore(restored.id)).resolves.toStrictEqual({
      outcome: "not-found",
    });
    await expect(service(alice).purge(restored.id)).resolves.toStrictEqual({
      outcome: "not-found",
    });

    await service(alice).delete(restored.id);
    await nextMillisecond();
    await service(alice).delete(purged.id);
    const deleted = await deletedBy(alice);
    expect(deleted.map((diorama) => diorama.id).slice(0, 2)).toStrictEqual([
      purged.id,
      restored.id,
    ]);
    expect(deleted[0]?.currentVersion.title).toBe("Purged");
    await expect(deletedBy(bob)).resolves.toStrictEqual([]);
    await expect(service(bob).restore(restored.id)).resolves.toStrictEqual({
      outcome: "not-found",
    });
    await expect(service(bob).purge(purged.id)).resolves.toStrictEqual({ outcome: "not-found" });

    await expect(service(alice).restore(restored.id)).resolves.toStrictEqual({
      outcome: "restored",
    });
    await expect(service(alice).restore(restored.id)).resolves.toStrictEqual({
      outcome: "not-found",
    });
    await expect(service(alice).open(restored.id)).resolves.toMatchObject({
      diorama: { archived: true, pinned: true },
    });

    expect(files.holds(purged.id)).toBe(true);
    await expect(service(alice).purge(purged.id)).resolves.toStrictEqual({
      outcome: "purged",
      fileErrors: [],
    });
    expect(files.holds(purged.id)).toBe(false);
    await expect(service(alice).restore(purged.id)).resolves.toStrictEqual({
      outcome: "not-found",
    });
    await expect(service(alice).purge(purged.id)).resolves.toStrictEqual({ outcome: "not-found" });
    expect((await deletedBy(alice)).map((diorama) => diorama.id)).not.toContain(purged.id);
  });

  it("the cleanup purges what was deleted longer ago than the retention", async () => {
    const retention = Temporal.Duration.from({ hours: 30 * 24 });
    const deletedAgo = async (title: string, ago: Temporal.Duration) => {
      const diorama = await publishNew(alice, title);
      await service(alice).delete(diorama.id);
      const deletedAt = Temporal.Now.instant().subtract(ago);
      await storage().rows.update("dioramas", { id: diorama.id }, { deletedAt });
      return diorama;
    };
    const live = await publishNew(alice, "Live");
    const recent = await deletedAgo("Recent", retention.subtract({ hours: 1 }));
    const restored = await deletedAgo("Restored", retention.add({ hours: 1 }));
    await service(alice).restore(restored.id);
    const old = await Promise.all(
      Array.from({ length: 3 }, async (_, index) =>
        deletedAgo(`Old ${String(index)}`, retention.add({ hours: 1 })),
      ),
    );

    const isOld = ({ id }: { id: string }) => old.some((each) => each.id === id);
    const { dioramas } = storage();
    const failure = new Error("Failed");
    const failingFirst = {
      ...dioramas,
      purgeLongDeleted: vi
        .fn<typeof dioramas.purgeLongDeleted>(dioramas.purgeLongDeleted)
        .mockRejectedValueOnce(failure),
    };
    await expect(purgeAfterRetention(failingFirst, retention)).resolves.toStrictEqual([failure]);
    expect((await deletedBy(alice)).filter(isOld)).toHaveLength(1);
    await expect(purgeAfterRetention(dioramas, retention)).resolves.toStrictEqual([]);

    const deleted = await deletedBy(alice);
    expect(deleted.map(({ id }) => id)).toContain(recent.id);
    expect(deleted.filter(isOld)).toStrictEqual([]);
    await expect(dioramas.purgeLongDeleted(locationOf(recent), retention)).resolves.toStrictEqual({
      outcome: "not-found",
    });
    await expect(dioramas.purgeLongDeleted(locationOf(restored), retention)).resolves.toStrictEqual(
      { outcome: "not-found" },
    );
    await expect(service(alice).restore(old[0]?.id ?? "")).resolves.toStrictEqual({
      outcome: "not-found",
    });
    await expect(service(alice).open(live.id)).resolves.toBeDefined();
    await expect(service(alice).open(restored.id)).resolves.toBeDefined();
  });

  it("files a purge fails to delete stay queued until the cleanup deletes them", async () => {
    const stuck = await publishNew(alice, "Stuck");
    await service(alice).delete(stuck.id);

    files.failingDeletes.add(stuck.id);
    const failed = await service(alice).purge(stuck.id);
    expect(failed.outcome === "purged" && failed.fileErrors).toHaveLength(1);
    expect(files.holds(stuck.id)).toBe(true);
    files.failingDeletes.delete(stuck.id);

    const stores = { dioramas: storage().dioramas, files: files.store };
    await expect(deleteAbandonedFiles(stores)).resolves.toStrictEqual([]);
    expect(files.holds(stuck.id)).toBe(true);
    await requestDeletionLongAgo(stuck.id);
    await expect(deleteAbandonedFiles(stores)).resolves.toStrictEqual([]);
    expect(files.holds(stuck.id)).toBe(false);
    await expect(
      storage().rows.find("dioramaFilesToDelete", { dioramaId: stuck.id }),
    ).resolves.toStrictEqual([]);
  });

  it("the cleanup deletes a file that a request stores after its diorama is purged", async () => {
    const purged = await publishNew(alice, "Purged during a request");
    const stores = { dioramas: storage().dioramas, files: files.store };
    await service(alice).delete(purged.id);
    await service(alice).purge(purged.id);
    await deleteAbandonedFiles(stores);
    await files.store.put(locationOf(purged), "late", html("Late"));

    await requestDeletionLongAgo(purged.id);
    await deleteAbandonedFiles(stores);
    expect(files.holds(purged.id)).toBe(false);
  });

  it("the cleanup deletes files that no version or draft uses", async () => {
    const diorama = await publishNew(alice, "First");
    const { id } = diorama;
    const stores = { dioramas: storage().dioramas, files: files.store };
    const second = await service(alice).publishChanges({
      dioramaId: id,
      baseVersionId: diorama.currentVersion.id,
      files: page("Second"),
    });
    expect(second.outcome).toBe("published");

    const started = await service(alice).startDraft({
      oauthGrantId: await createTestGrant(storage(), alice),
      dioramaId: id,
      empty: false,
    });
    if (started.outcome !== "started") throw new Error(started.outcome);
    const stage = async (path: string, content: Uint8Array<ArrayBuffer>, sha256: string) =>
      service(alice).putDraftFile(uploadTo(started), {
        path,
        sha256,
        size: content.byteLength,
        body: new Blob([content]).stream(),
      });
    const staged = html("Staged");
    await expect(stage("staged.html", staged, await sha256Hex(staged))).resolves.toMatchObject({
      outcome: "stored",
    });
    const published = html("First");
    await expect(stage("again.html", published, await sha256Hex(published))).resolves.toMatchObject(
      { outcome: "stored" },
    );
    await expect(stage("wrong.html", staged, "00".repeat(32))).resolves.toMatchObject({
      outcome: "invalid",
    });
    expect([files.count(id), await countedFiles(id)]).toStrictEqual([3, 4]);

    await deleteAbandonedFiles(stores);
    expect([files.count(id), await countedFiles(id)]).toStrictEqual([3, 4]);

    await reserveLongAgo(storage(), id);
    files.failingDeletes.add(id);
    await expect(deleteAbandonedFiles(stores)).resolves.toHaveLength(1);
    files.failingDeletes.delete(id);
    expect([files.count(id), await countedFiles(id)]).toStrictEqual([3, 4]);
    await expect(
      stores.dioramas.tryReserveStorage({ orgId: alice.orgId, dioramaId: id }, [
        { sha256: "00".repeat(32), size: staged.byteLength },
      ]),
    ).resolves.toStrictEqual({ outcome: "being-deleted" });

    await reserveLongAgo(storage(), id);
    await storage().rows.update(
      "storedFiles",
      { dioramaId: id, sha256: "00".repeat(32) },
      { deletionLeaseExpiresAt: Temporal.Now.instant() },
    );
    await expect(deleteAbandonedFiles(stores)).resolves.toStrictEqual([]);
    expect([files.count(id), await countedFiles(id)]).toStrictEqual([3, 3]);

    await expect(
      service(alice).removeDraftFile(uploadTo(started), "staged.html"),
    ).resolves.toMatchObject({
      outcome: "changed",
    });
    await reserveLongAgo(storage(), id);
    await expect(deleteAbandonedFiles(stores)).resolves.toStrictEqual([]);
    expect([files.count(id), await countedFiles(id)]).toStrictEqual([2, 2]);
  });

  it("a publish of a file that the cleanup is deleting stores it again afterwards", async () => {
    const diorama = await publishNew(alice, "Kept");
    const { id } = diorama;
    const store = storage().dioramas;
    const content = html("Contested");
    const sha256 = await sha256Hex(content);
    const location = locationOf(diorama);
    await store.tryReserveStorage(location, [{ sha256, size: content.byteLength }]);
    await files.store.put(location, sha256, content);
    await reserveLongAgo(storage(), id);

    const hour = Temporal.Duration.from({ hours: 1 });
    const { lease } = await store.leaseUnusedFiles(hour, hour, 20);
    expect(lease.files).toStrictEqual([{ ...location, sha256 }]);
    await expect(store.leaseUnusedFiles(hour, hour, 20)).resolves.toMatchObject({ checked: 0 });

    const reserve = vi.spyOn(store, "tryReserveStorage");
    const publish = service(alice, store).publishChanges({
      dioramaId: id,
      baseVersionId: diorama.currentVersion.id,
      files: page("Contested"),
    });
    await vi.waitFor(async () => {
      expect(reserve).toHaveResolvedWith({ outcome: "being-deleted" });
    });
    await files.store.delete(location, sha256);
    await store.endDeletionLease(lease, lease.files);

    await expect(publish).resolves.toMatchObject({ outcome: "published" });
    await expect(files.store.stream(location, sha256)).resolves.toBeDefined();
    await expect(countedFiles(id)).resolves.toBe(2);
  });

  it("a cleanup that lost its lease changes nothing", async () => {
    const { id } = await publishNew(alice, "Interrupted");
    const store = storage().dioramas;
    const contents = [{ sha256: await sha256Hex(html("Abandoned")), size: 1 }];
    await store.tryReserveStorage({ orgId: alice.orgId, dioramaId: id }, contents);
    await reserveLongAgo(storage(), id);
    const hour = Temporal.Duration.from({ hours: 1 });
    const { lease } = await store.leaseUnusedFiles(
      hour,
      Temporal.Duration.from({ seconds: 0 }),
      20,
    );
    expect(lease.files).toHaveLength(1);

    await expect(
      store.tryReserveStorage({ orgId: alice.orgId, dioramaId: id }, contents),
    ).resolves.toStrictEqual({
      outcome: "reserved",
    });
    await store.endDeletionLease(lease, lease.files);
    await expect(countedFiles(id)).resolves.toBe(2);
  });

  describe("in a personal org", () => {
    let owner: OrgMember;

    beforeEach(async () => {
      owner = await signInTestMember(storage(), await createTestOrg(storage(), "personal"), {
        subject: crypto.randomUUID(),
      });
    });

    const expectRefused = async (message: RegExp, title: string) => {
      const stored = files.puts.length;
      await expect(service(owner).create({ files: page(title) })).resolves.toMatchObject({
        outcome: "invalid",
        message: expect.stringMatching(message) as unknown,
      });
      expect(files.puts).toHaveLength(stored);
      await expect(publishNew(alice, title)).resolves.toBeDefined();
    };

    it("full storage refuses publishes until a diorama is purged", async () => {
      const large = await publishNew(owner, "Large");
      await setStoredSize(large.id, personalOrgLimits.maxFileBytes);
      await expectRefused(/storage is full/, "After full");

      await service(owner).delete(large.id);
      await expectRefused(/storage is full/, "After deleting");
      await service(owner).purge(large.id);
      await expect(publishNew(owner, "After purging")).resolves.toBeDefined();
    });

    it("files of a draft count until it expires and the cleanup deletes them", async () => {
      const started = await service(owner).startDraft({
        oauthGrantId: await createTestGrant(storage(), owner),
        empty: true,
      });
      if (started.outcome !== "started") throw new Error(started.outcome);
      const { draft } = started;
      const stage = async (path: string, text: string) => {
        const content = html(text);
        return service(owner).putDraftFile(uploadTo(started), {
          path,
          sha256: await sha256Hex(content),
          size: content.byteLength,
          body: new Blob([content]).stream(),
        });
      };
      await expect(stage("index.html", "Staged")).resolves.toMatchObject({ outcome: "stored" });
      await setStoredSize(draft.dioramaId, personalOrgLimits.maxFileBytes);
      await expect(stage("index.html", "Staged")).resolves.toMatchObject({ outcome: "stored" });
      await expect(stage("more.html", "More")).resolves.toMatchObject({
        outcome: "invalid",
        message: expect.stringMatching(/storage is full/) as unknown,
      });
      await expectRefused(/storage is full/, "Beside the draft");

      await expireDraft(storage(), draft.id);
      await storage().drafts.deleteExpired();
      await reserveLongAgo(storage(), draft.dioramaId);
      await expect(
        deleteAbandonedFiles({ dioramas: storage().dioramas, files: files.store }),
      ).resolves.toStrictEqual([]);
      expect(files.holds(draft.dioramaId)).toBe(false);
      await expect(publishNew(owner, "After the cleanup")).resolves.toBeDefined();
    });

    it("concurrent publishes can't all fit in the same space", async () => {
      const large = await publishNew(owner, "Large");
      await setStoredSize(large.id, personalOrgLimits.maxFileBytes - 4096);
      const together = await Promise.all(
        ["1", "2", "3", "4"].map(async (title) => service(owner).create({ files: page(title) })),
      );
      expect(together.filter(({ outcome }) => outcome === "published")).toHaveLength(1);
    });

    it("publishes are limited until the window ends, also when they start together", async () => {
      const setPublishes = async (set: Record<string, unknown>) =>
        storage().rows.update("orgPublishes", { orgId: owner.orgId }, set);
      await publishNew(owner, "First");
      await setPublishes({ count: personalOrgLimits.publishes.count - 1 });
      const together = await Promise.all(
        Array.from({ length: 4 }, async () => service(owner).create({ files: page("Together") })),
      );
      expect(together.filter(({ outcome }) => outcome === "published")).toHaveLength(1);
      await expectRefused(/Try again later/, "After the limit");

      await setPublishes({
        windowStart: Temporal.Now.instant().subtract(personalOrgLimits.publishes.per),
      });
      await expect(publishNew(owner, "Next window")).resolves.toBeDefined();
    });
  });
});
