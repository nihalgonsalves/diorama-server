import {
  createContentReader,
  type ContentReader,
} from "@diorama-server/core/content/content-access";
import {
  createContentHosts,
  openPath,
  openVersionPath,
} from "@diorama-server/core/content/content-hosts";
import { generateSecret, hashSecret } from "@diorama-server/core/crypto/secrets";
import type { Diorama } from "@diorama-server/core/dioramas/diorama-store";
import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import type { Services } from "@diorama-server/core/services";
import { createTestServices } from "@diorama-server/core/testing";
import { typeId } from "@diorama-server/core/type-ids";
import { createPostgresStores } from "@diorama-server/storage-postgres/stores";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeAll, describe, expect, it } from "vitest";

import {
  config,
  fileStore,
  publishPage,
  signInToApp,
  startServer,
  testEnv,
} from "../../test/testing.ts";
import { bootstrapResultSchema } from "../shared/api.ts";
import { signInPath } from "../shared/shell.ts";

import { createShellData, type ShellData } from "./shell.ts";

const hosts = createContentHosts(config);
const versionOf = (diorama: Diorama) => ({
  dioramaId: diorama.id,
  versionId: diorama.currentVersion.id,
});

const getDb = useTestDatabase();

const appUrl = (path: string) => new URL(path, config.publicUrl);

describe("viewing a diorama", () => {
  let appFetch: typeof fetch;
  let reader: ContentReader;
  let dioramasFor: Services["dioramasFor"];
  let findShell: ShellData;

  beforeAll(async () => {
    appFetch = await startServer(getDb);
    const stores = createPostgresStores(getDb());
    reader = createContentReader({ content: stores.content, files: fileStore });
    ({ dioramasFor } = createTestServices(stores, fileStore));
    findShell = createShellData({ config, dioramasFor, orgs: stores.orgs });
  });

  const signIn = async (login: string) => {
    const { browse, principal } = await signInToApp(appFetch, login);

    const startViewing = async (
      diorama: Diorama,
      body: Record<string, unknown>,
      headers: Record<string, string> = { "sec-fetch-site": "same-origin" },
    ) =>
      (
        await browse(appUrl(`/api/dioramas/${typeId("dio", diorama.id)}/bootstrap`), {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ version_id: typeId("ver", diorama.currentVersion.id), ...body }),
        })
      ).response;

    const shellFor = async (
      id: string,
      {
        slug = principal.orgSlug,
        versionId,
        query = "",
      }: { slug?: string; versionId?: string; query?: string } = {},
    ) =>
      findShell(principal, {
        params: {
          slug,
          id,
          versionId,
        },
        query,
      });

    return { browse, startViewing, shellFor, dioramas: dioramasFor(principal) };
  };

  it("a signed-out visitor can't start viewing", async () => {
    const api = await appFetch(appUrl("/api/dioramas/dio_01h455vb4pex5vsknk084sn02q/bootstrap"), {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: "{}",
    });
    expect(api.status).toBe(401);
  });

  it("the shell frames the diorama's own host", async () => {
    const alice = await signIn("alice@example.com");
    const diorama = await publishPage(alice.dioramas, "page");

    await expect(
      alice.shellFor(typeId("dio", diorama.id), { query: "path=%2Fdocs%2F" }),
    ).resolves.toMatchObject({
      outcome: "found",
      config: {
        dioramaId: typeId("dio", diorama.id),
        path: "/docs/",
        shownVersionId: typeId("ver", diorama.currentVersion.id),
        contentOrigin: hosts.versionOrigin(versionOf(diorama)),
      },
    });
    await expect(
      alice.shellFor(typeId("dio", diorama.id), {
        versionId: typeId("ver", diorama.currentVersion.id),
      }),
    ).resolves.toMatchObject({
      outcome: "found",
      config: { versionId: typeId("ver", diorama.currentVersion.id) },
    });
    await expect(
      alice.shellFor(typeId("dio", diorama.id), { query: `path=${"a".repeat(3000)}` }),
    ).resolves.toStrictEqual({ outcome: "invalid" });
  });

  it("the shell shows a version's own title, and lists versions newest first", async () => {
    const alice = await signIn("alice@example.com");
    const first = await publishPage(alice.dioramas, "<title>First</title>page");
    const second = await alice.dioramas.publishChanges({
      dioramaId: first.id,
      baseVersionId: first.currentVersion.id,
      files: [{ path: "index.html", content: new TextEncoder().encode("<title>Second</title>") }],
    });
    if (second.outcome !== "published") throw new Error(`Publishing failed: ${second.outcome}`);
    const other = await publishPage(alice.dioramas, "other");

    const shown = await alice.shellFor(typeId("dio", first.id), {
      versionId: typeId("ver", first.currentVersion.id),
    });
    expect(shown).toMatchObject({ outcome: "found", config: { title: "First" } });
    expect(
      shown.outcome === "found" &&
        shown.config.versions.map(({ number, title }) => [number, title]),
    ).toStrictEqual([
      [2, "Second"],
      [1, "First"],
    ]);
    await expect(alice.shellFor(typeId("dio", first.id))).resolves.toMatchObject({
      config: { title: "Second" },
    });
    await expect(
      alice.shellFor(typeId("dio", first.id), {
        versionId: typeId("ver", other.currentVersion.id),
      }),
    ).resolves.toStrictEqual({ outcome: "not-found" });
  });

  it("the shell gets a bootstrap token bound to the frame's binding secret", async () => {
    const alice = await signIn("alice@example.com");
    const diorama = await publishPage(alice.dioramas, "<title>Page</title>page");
    const bindingSecret = generateSecret();

    const response = await alice.startViewing(diorama, {
      binding_hash: hashSecret(bindingSecret),
      path: "/docs/",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { url, title } = bootstrapResultSchema.parse(await response.json());
    expect(title).toBe("Page");
    const location = new URL(url);
    expect(location.origin).toBe(hosts.versionOrigin(versionOf(diorama)));
    expect(location.pathname).toBe("/_diorama/v1/bootstrap");
    expect(location.searchParams.get("path")).toBe("/docs/");

    const token = location.searchParams.get("token") ?? "";
    await expect(
      reader.exchangeBootstrap(
        token,
        { kind: "version", ...versionOf(diorama) },
        () => bindingSecret,
      ),
    ).resolves.toMatchObject({ grant: versionOf(diorama) });
    await expect(
      reader.exchangeBootstrap(
        token,
        { kind: "version", ...versionOf(diorama) },
        () => bindingSecret,
      ),
    ).resolves.toBeUndefined();

    expect((await alice.startViewing(diorama, { binding_hash: "short" })).status).toBe(400);
    expect(
      (
        await alice.startViewing(
          diorama,
          { binding_hash: hashSecret(bindingSecret) },
          { "sec-fetch-site": "cross-site" },
        )
      ).status,
    ).toBe(403);
  });

  it("opening a diorama's own host signs in through the app, for its current version", async () => {
    const alice = await signIn("alice@example.com");
    const bob = await signIn("bob@example.com");
    const diorama = await publishPage(alice.dioramas, "page");
    const bindingSecret = generateSecret();
    const openUrl = (binding: string) =>
      appUrl(`${openPath(diorama.id)}?binding=${binding}&path=%2Fdocs%2F`);

    const { response: linked } = await alice.browse(appUrl(openPath(diorama.id)));
    expect(linked.headers.get("location")).toBe(hosts.dioramaOrigin(diorama.id));

    const { response } = await alice.browse(openUrl(hashSecret(bindingSecret)), {
      headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" },
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin).toBe(hosts.dioramaOrigin(diorama.id));
    expect(location.pathname).toBe("/_diorama/v1/bootstrap");
    expect(location.searchParams.get("path")).toBe("/docs/");
    const token = location.searchParams.get("token") ?? "";
    const dioramaHost = { kind: "diorama", dioramaId: diorama.id } as const;
    await expect(
      reader.exchangeBootstrap(
        token,
        { kind: "version", ...versionOf(diorama) },
        () => bindingSecret,
      ),
    ).resolves.toBeUndefined();

    const { response: again } = await alice.browse(openUrl(hashSecret(bindingSecret)));
    const tokenAgain = new URL(again.headers.get("location") ?? "").searchParams.get("token") ?? "";
    await expect(
      reader.exchangeBootstrap(tokenAgain, dioramaHost, () => bindingSecret),
    ).resolves.toMatchObject({ grant: { ...versionOf(diorama), frameAncestors: undefined } });

    expect((await bob.browse(openUrl(hashSecret(bindingSecret)))).response.status).toBe(404);
    expect((await alice.browse(openUrl("short"))).response.status).toBe(404);
    const signedOut = await appFetch(openUrl(hashSecret(bindingSecret)), { redirect: "manual" });
    expect(signedOut.status).toBe(303);
    expect(signedOut.headers.get("location")).toContain("/auth/sign-in?return_to=");
  });

  it("a version's own host leads back to its page", async () => {
    const alice = await signIn("alice@example.com");
    const diorama = await publishPage(alice.dioramas, "page");
    const path = `${openVersionPath(versionOf(diorama))}?path=%2Fdocs%2F`;

    const { url } = await alice.browse(appUrl(path));
    expect(url.href).toBe(
      appUrl(
        viewerPath(
          testEnv.ORG_SLUG,
          typeId("dio", diorama.id),
          typeId("ver", diorama.currentVersion.id),
          "/docs/",
        ),
      ).href,
    );

    const signedOut = await appFetch(appUrl(path), { redirect: "manual" });
    expect(signedOut.headers.get("location")).toBe(appUrl(signInPath(path)).href);
  });

  it("other users, unknown dioramas, wrong org slugs and other dioramas' versions look the same", async () => {
    const alice = await signIn("alice@example.com");
    const bob = await signIn("bob@example.com");
    const diorama = await publishPage(alice.dioramas, "page");
    const other = await publishPage(alice.dioramas, "other");

    const notFound = { outcome: "not-found" };
    await expect(bob.shellFor(typeId("dio", diorama.id))).resolves.toStrictEqual(notFound);
    for (const id of [typeId("dio", crypto.randomUUID()), diorama.id, "not-an-id"]) {
      await expect(alice.shellFor(id)).resolves.toStrictEqual(notFound);
    }

    await expect(
      alice.shellFor(typeId("dio", diorama.id), { slug: "another-org" }),
    ).resolves.toStrictEqual(notFound);
    const versionPath = appUrl(openVersionPath(versionOf(diorama)));
    expect((await bob.browse(versionPath)).response.status).toBe(404);

    const binding_hash = hashSecret(generateSecret());
    expect((await bob.startViewing(diorama, { binding_hash })).status).toBe(404);
    expect(
      (
        await alice.startViewing(diorama, {
          binding_hash,
          version_id: typeId("ver", other.currentVersion.id),
        })
      ).status,
    ).toBe(404);
  });
});
