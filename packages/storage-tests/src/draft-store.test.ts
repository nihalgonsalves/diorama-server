import { type OrgMember, orgUserOf } from "@diorama-server/core/auth/principal";
import type { FileStore } from "@diorama-server/core/content/file-store";
import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { hashSecret } from "@diorama-server/core/crypto/secrets";
import type { DraftForUpload } from "@diorama-server/core/dioramas/draft-store";
import { deleteAbandonedFiles } from "@diorama-server/core/dioramas/file-deletions";
import type { DraftBaseMoved } from "@diorama-server/core/dioramas/service/drafting";
import type { PublishResult } from "@diorama-server/core/dioramas/service/publishing";
import {
  createMemoryFileStore,
  createTestGrant,
  createTestOrg,
  createTestServices,
  expireDraft,
  reserveLongAgo,
  signInTestMember,
} from "@diorama-server/core/testing";
import { beforeEach, describe, expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const textOf = (text: string) => new TextEncoder().encode(text);

const publishedPaths = (result: PublishResult | DraftBaseMoved) => {
  if (result.outcome !== "published") throw new Error(`Publishing failed: ${result.outcome}`);
  return result.files.map((file) => file.path).toSorted();
};

const draftRow = async (id: string) => {
  const [row] = await storage().rows.find("drafts", { id });
  return row;
};

describe("drafts", () => {
  let alice: OrgMember;
  let oauthGrantId: string;
  let files: ReturnType<typeof createMemoryFileStore>;

  const service = (store: FileStore = files.store, principal = alice) =>
    createTestServices(storage(), store).dioramasFor(principal);

  const serviceInterruptedBy = (during: () => Promise<void>) => {
    let interrupted = false;
    return service({
      inOrg: (orgId) => {
        const store = files.store.inOrg(orgId);
        return {
          ...store,
          stream: async (dioramaId, sha256) => {
            if (!interrupted) {
              interrupted = true;
              await during();
            }
            return store.stream(dioramaId, sha256);
          },
        };
      },
    });
  };

  const put = async (draft: DraftForUpload, path: string, content: Uint8Array<ArrayBuffer>) =>
    service().putDraftFile(draft, {
      path,
      sha256: await sha256Hex(content),
      size: content.byteLength,
      body: new Blob([content]).stream(),
    });

  const startDraft = async (dioramaId?: string) => {
    const started = await service().startDraft({
      oauthGrantId,
      dioramaId,
      empty: false,
    });
    if (started.outcome !== "started") throw new Error(started.outcome);
    return { ...started.draft, tokenHash: hashSecret(started.token) };
  };

  const startNewDraft = async () => {
    const draft = await startDraft();
    await put(draft, "index.html", textOf("<title>New</title>"));
    return draft;
  };

  const startDraftOfExisting = async () => {
    const created = await service().create({
      files: [{ path: "index.html", content: textOf("<title>Existing</title>") }],
    });
    if (created.outcome !== "published") throw new Error(created.outcome);
    return startDraft(created.diorama.id);
  };

  const kinds = [
    ["a new diorama", startNewDraft],
    ["an existing diorama", startDraftOfExisting],
  ] as const;

  const cleanUp = async () => {
    await storage().drafts.deleteExpired();
    await expect(
      deleteAbandonedFiles({
        dioramas: storage().dioramas,
        files: files.store,
      }),
    ).resolves.toStrictEqual([]);
  };

  beforeEach(async () => {
    files = createMemoryFileStore();
    alice = await signInTestMember(storage(), await createTestOrg(storage()), {
      subject: crypto.randomUUID(),
    });
    oauthGrantId = await createTestGrant(storage(), alice);
  });

  it("an upload that fails doesn't use up the draft's byte limit", async () => {
    const draft = await startDraft();
    const content = textOf("body{}");
    const failing = service({
      inOrg: (orgId) => ({
        ...files.store.inOrg(orgId),
        putStream: async () => {
          throw new Error("The connection closed");
        },
      }),
    });
    await expect(
      failing.putDraftFile(draft, {
        path: "site.css",
        sha256: await sha256Hex(content),
        size: content.byteLength,
        body: new Blob([content]).stream(),
      }),
    ).rejects.toThrow("The connection closed");
    await expect(draftRow(draft.id)).resolves.toMatchObject({ bytesWritten: 0 });
    await put(draft, "site.css", content);
    await expect(draftRow(draft.id)).resolves.toMatchObject({ bytesWritten: content.byteLength });
  });

  it.each([
    [
      "is replaced",
      async (draftId: string) => {
        await service().renewUploadToken({ oauthGrantId, draftId });
      },
    ],
    [
      "expires",
      async (draftId: string) => {
        const past = Temporal.Now.instant().subtract({ seconds: 1 });
        await storage().rows.update("drafts", { id: draftId }, { tokenExpiresAt: past });
      },
    ],
  ])("an upload changes nothing if its token %s during the upload", async (_, endToken) => {
    const draft = await startDraft();
    const content = textOf("body{}");
    const slow = service({
      inOrg: (orgId) => {
        const store = files.store.inOrg(orgId);
        return {
          ...store,
          putStream: async (...args) => {
            const stored = await store.putStream(...args);
            await endToken(draft.id);
            return stored;
          },
        };
      },
    });
    await expect(
      slow.putDraftFile(draft, {
        path: "site.css",
        sha256: await sha256Hex(content),
        size: content.byteLength,
        body: new Blob([content]).stream(),
      }),
    ).resolves.toStrictEqual({ outcome: "not-found" });
    await expect(draftRow(draft.id)).resolves.toMatchObject({ revision: 0, bytesWritten: 0 });
  });

  it.each(kinds)("a change during the publish of %s is never lost", async (_, start) => {
    const draft = await start();
    const publish = { oauthGrantId, draftId: draft.id };
    const interrupted = serviceInterruptedBy(async () => {
      await put(draft, "late.css", textOf("p{}"));
    });
    await expect(interrupted.publishDraft(publish)).resolves.toStrictEqual({
      outcome: "invalid",
      message: expect.stringContaining("The draft changed while it was publishing") as unknown,
    });
    const published = await service().publishDraft(publish);
    expect(publishedPaths(published)).toStrictEqual(["index.html", "late.css"]);
    await expect(put(draft, "later.css", textOf("p{}"))).resolves.toStrictEqual({
      outcome: "not-found",
    });
  });

  it.each(kinds)("a draft of %s publishes only once", async (_, start) => {
    const overtaken = await start();
    const publish = { oauthGrantId, draftId: overtaken.id };
    const interrupted = serviceInterruptedBy(async () => {
      publishedPaths(await service().publishDraft(publish));
    });
    await expect(interrupted.publishDraft(publish)).resolves.toStrictEqual({
      outcome: "invalid",
      message: expect.stringContaining("No such draft") as unknown,
    });

    const contested = await start();
    const results = await Promise.all(
      Array.from({ length: 4 }, async () =>
        service().publishDraft({ oauthGrantId, draftId: contested.id }),
      ),
    );
    expect(results.filter(({ outcome }) => outcome === "published")).toHaveLength(1);
    await expect(service().view(contested.dioramaId)).resolves.toMatchObject({
      version: { number: contested.kind === "new" ? 1 : 2 },
    });
  });

  const recolor = (draft: DraftForUpload, from: string, to: string) => ({
    oauthGrantId,
    draftId: draft.id,
    edits: [{ path: "site.css", oldText: from, newText: to }],
  });

  it("an edit never overwrites a change that another server made during it", async () => {
    const draft = await startNewDraft();
    await put(draft, "site.css", textOf("p{color:red}"));
    const interrupted = serviceInterruptedBy(async () => {
      await put(draft, "site.css", textOf("a{color:red}"));
    });
    await expect(interrupted.editDraft(recolor(draft, "red", "blue"))).resolves.toStrictEqual({
      outcome: "invalid",
      message: expect.stringContaining("The draft changed during this edit") as unknown,
    });
    await expect(draftRow(draft.id)).resolves.toMatchObject({
      revision: 3,
      bytesWritten: "<title>New</title>p{color:red}a{color:red}".length,
    });
    await expect(interrupted.editDraft(recolor(draft, "red", "blue"))).resolves.toMatchObject({
      outcome: "edited",
    });
    await expect(
      service().readDraftTextFile({ oauthGrantId, draftId: draft.id, path: "site.css" }),
    ).resolves.toMatchObject({ text: "a{color:blue}" });
  });

  it("an edit that a publish overtakes changes nothing", async () => {
    const draft = await startNewDraft();
    await put(draft, "site.css", textOf("p{color:red}"));
    const interrupted = service({
      inOrg: (orgId) => {
        const store = files.store.inOrg(orgId);
        return {
          ...store,
          put: async (...stored) => {
            await store.put(...stored);
            publishedPaths(await service().publishDraft({ oauthGrantId, draftId: draft.id }));
          },
        };
      },
    });
    await expect(interrupted.editDraft(recolor(draft, "red", "blue"))).resolves.toStrictEqual({
      outcome: "invalid",
      message: expect.stringContaining("No such draft") as unknown,
    });
    const published = await service().open(draft.dioramaId);
    expect(published?.files.map((file) => file.sha256)).toContain(
      await sha256Hex(textOf("p{color:red}")),
    );
  });

  it("edits of one draft at the same time all apply", async () => {
    const draft = await startNewDraft();
    const colors = Array.from({ length: 12 }, (_, index) => `<${index}>`);
    await put(draft, "site.css", textOf(colors.join("")));
    const dioramas = service();
    const edited = await Promise.all(
      colors.map(async (color, index) => dioramas.editDraft(recolor(draft, color, `[${index}]`))),
    );
    expect(new Set(edited.map(({ outcome }) => outcome))).toStrictEqual(new Set(["edited"]));
    await expect(
      dioramas.readDraftTextFile({ oauthGrantId, draftId: draft.id, path: "site.css" }),
    ).resolves.toMatchObject({ text: colors.map((_, index) => `[${index}]`).join("") });
  });

  it("each change extends a draft, but never past its grant", async () => {
    const draft = await startNewDraft();
    const soon = Temporal.Now.instant().add({ minutes: 1 }).round("millisecond");
    await storage().rows.update("drafts", { id: draft.id }, { expiresAt: soon });
    const renewal = await service().renewUploadToken({ oauthGrantId, draftId: draft.id });
    if (renewal.outcome !== "started") throw new Error(renewal.outcome);
    const renewed = await draftRow(draft.id);
    expect(renewed?.["expiresAt"]).toStrictEqual(soon);

    const tokenHash = hashSecret(renewal.token);
    await service().removeDraftFile({ ...draft, tokenHash }, "index.html");
    const changed = await draftRow(draft.id);
    expect(changed?.["revision"]).toBe(2);
    expect(changed?.["expiresAt"]).toStrictEqual(draft.expiresAt);
  });

  it.each(kinds)(
    "the cleanup keeps the files of a draft of %s until it expires",
    async (_, start) => {
      const draft = await start();
      const { dioramaId } = draft;
      const published = draft.kind === "new" ? 0 : 1;
      await put(draft, "drafted.css", textOf("p{}"));
      const drafted = files.count(dioramaId);

      await reserveLongAgo(storage(), dioramaId);
      await cleanUp();
      expect(files.count(dioramaId)).toBe(drafted);

      await expireDraft(storage(), draft.id);
      await expect(put(draft, "late.css", textOf("a{}"))).resolves.toStrictEqual({
        outcome: "not-found",
      });
      await expect(
        service().publishDraft({ oauthGrantId, draftId: draft.id }),
      ).resolves.toMatchObject({ outcome: "invalid" });
      await reserveLongAgo(storage(), dioramaId);
      await cleanUp();
      expect(files.count(dioramaId)).toBe(published);
      await expect(storage().rows.find("storedFiles", { dioramaId })).resolves.toHaveLength(
        published,
      );
    },
  );

  it.each(kinds)("a link to a draft of %s opens nothing once the draft ends", async (_, start) => {
    const draft = await start();
    const content = storage().content;
    const saveLink = async (tokenHash: string) =>
      content.saveBootstrap(
        { kind: "draft", ...orgUserOf(alice), dioramaId: draft.dioramaId, draftId: draft.id },
        tokenHash,
        {
          binding: { kind: "agent" },
          grant: { heldBy: { kind: "oauth", oauthGrantId }, frameAncestors: undefined },
        },
        Temporal.Duration.from({ minutes: 2 }),
      );
    const tokenHash = crypto.randomUUID();
    await expect(saveLink(tokenHash)).resolves.toBeDefined();
    await expect(
      service().publishDraft({ oauthGrantId, draftId: draft.id }),
    ).resolves.toMatchObject({ outcome: "published" });
    const taken = await content.takeBootstrap(tokenHash);
    if (taken?.grant.kind !== "draft") throw new Error("The link was not for the draft");
    await expect(content.resolveDraftPath(taken.grant, "index.html")).resolves.toBeUndefined();
    await expect(saveLink(crypto.randomUUID())).resolves.toBeUndefined();
  });

  it("only its own person, org and connection can use a draft", async () => {
    const draft = await startNewDraft();
    const otherOrgId = await createTestOrg(storage());
    const colleague = await signInTestMember(storage(), alice.orgId, { subject: "colleague" });
    for (const [principal, grantId] of [
      [colleague, oauthGrantId],
      [{ ...alice, orgId: otherOrgId }, oauthGrantId],
      [alice, await createTestGrant(storage(), alice)],
    ] as const) {
      const outsider = service(files.store, principal);
      const use = { oauthGrantId: grantId, draftId: draft.id };
      await expect(outsider.publishDraft(use)).resolves.toMatchObject({ outcome: "invalid" });
      await expect(outsider.renewUploadToken(use)).resolves.toMatchObject({ outcome: "invalid" });
      await expect(outsider.editDraft({ ...use, remove: ["index.html"] })).resolves.toMatchObject({
        outcome: "invalid",
      });
      await expect(
        outsider.readDraftTextFile({ ...use, path: "index.html" }),
      ).resolves.toMatchObject({ outcome: "invalid" });
    }
    await expect(
      storage().drafts.createDraft(
        {
          ...orgUserOf(alice),
          orgId: otherOrgId,
          id: crypto.randomUUID(),
          oauthGrantId,
          dioramaId: crypto.randomUUID(),
          baseVersionId: undefined,
          empty: false,
        },
        Temporal.Duration.from({ hours: 1 }),
        { hash: crypto.randomUUID(), ttl: Temporal.Duration.from({ hours: 1 }) },
      ),
    ).rejects.toSatisfy((error) => storage().refusalIn(error) === "foreign-key");
    await expect(
      service().publishDraft({ oauthGrantId, draftId: draft.id }),
    ).resolves.toMatchObject({ outcome: "published" });
  });
});
