import { utf8 } from "@diorama-server/core/crypto/encoding";
import { readWholeArchive } from "@diorama-server/core/dioramas/draft-archive";
import type { Services } from "@diorama-server/core/services";
import { createTestServices } from "@diorama-server/core/testing";
import { typeId } from "@diorama-server/core/type-ids";
import { createPostgresStores } from "@diorama-server/storage-postgres/stores";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { Hono } from "hono";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  config,
  directivesOf,
  fileStore,
  publishPage,
  renderedPageSchema,
  signInToApp,
  startServer,
  testEnv,
} from "../../test/testing.ts";
import { defaultSecurityHeaders } from "../http/security-headers.ts";
import { downloadPath } from "../shared/downloads.ts";
import { justSignedOutPath, signInPath } from "../shared/shell.ts";
import { thumbnailPath } from "../shared/thumbnails.ts";

import { createIndexData, type IndexData } from "./index-page.ts";

const getDb = useTestDatabase();

const appUrl = (path: string) => new URL(path, config.publicUrl);

const webAppManifestSchema = z.object({
  name: z.string(),
  start_url: z.string(),
  icons: z.array(z.object({ src: z.string(), type: z.string() })),
});

const hstsFor = async (publicUrl: string) => {
  const app = new Hono();
  app.use(defaultSecurityHeaders({ ...config, publicUrl: new URL(publicUrl) }));
  app.get("/", (c) => c.text("ok"));
  return (await app.request("/")).headers.get("strict-transport-security");
};

describe("pages", () => {
  let appFetch: typeof fetch;
  let dioramasFor: Services["dioramasFor"];
  let listIndex: IndexData;

  beforeAll(async () => {
    appFetch = await startServer(getDb);
    ({ dioramasFor } = createTestServices(createPostgresStores(getDb()), fileStore));
    listIndex = createIndexData({ config, dioramasFor });
  });

  const signIn = async (login: string) => {
    const { browse, principal } = await signInToApp(appFetch, login);
    const dioramas = dioramasFor(principal);
    return {
      browse,
      principal,
      publish: async (title: string) => publishPage(dioramas, `<title>${title}</title><p>page</p>`),
    };
  };

  it("are rendered for whoever's session the request carries, under one strict policy", async () => {
    const alice = await signIn("alice@example.com");
    const { response } = await alice.browse(appUrl("/org/test-org/dioramas/any?path=%2F"));
    expect(response.status).toBe(200);
    const page = renderedPageSchema.parse(await response.json());
    expect(page.path).toBe("/org/test-org/dioramas/any?path=%2F");
    expect(page.principal?.email).toBe("alice@example.com");

    const policy = directivesOf(response.headers.get("content-security-policy"));
    expect(policy.get("default-src")).toStrictEqual(["'none'"]);
    expect(policy.get("script-src")).toContain(`'nonce-${page.nonce}'`);
    expect(policy.get("script-src")).toContain("'strict-dynamic'");
    expect(policy.get("script-src")).not.toContain("'unsafe-inline'");
    expect(policy.get("style-src")).toContain("'self'");
    expect(policy.has("style-src-attr")).toBe(false);
    expect(policy.get("manifest-src")).toStrictEqual([
      appUrl("/manifest.webmanifest").href,
      "https://*.content.localhost:4002",
    ]);
    expect(policy.get("img-src")).toStrictEqual([
      appUrl("/thumbnails/").href,
      appUrl("/icon.png").href,
      appUrl("/app-icon.png").href,
      appUrl("/app-icon.svg").href,
      appUrl("/assets/").href,
      // Only in development, as in these tests.
      appUrl("/src/assets/").href,
      "data:",
    ]);
    expect(policy.get("frame-src")).toStrictEqual(["https://*.content.localhost:4002", "blob:"]);
    expect(policy.get("form-action")).toStrictEqual(["'self'"]);
    expect(policy.get("frame-ancestors")).toStrictEqual(["'none'"]);
    expect(response.headers.get("cache-control")).toBe("no-store");

    const signedOut = renderedPageSchema.parse(
      await (await appFetch(appUrl(justSignedOutPath))).json(),
    );
    expect(signedOut.principal).toBeUndefined();
    expect(signedOut.nonce).not.toBe(page.nonce);
  });

  it("only the docs allow style attributes", async () => {
    for (const path of ["/docs", "/docs/any"]) {
      const response = await appFetch(appUrl(path));
      const policy = directivesOf(response.headers.get("content-security-policy"));
      expect(policy.get("style-src-attr"), path).toStrictEqual(["'unsafe-inline'"]);
      expect(policy.get("script-src"), path).not.toContain("'unsafe-inline'");
    }
    for (const path of ["/docsearch", justSignedOutPath]) {
      const response = await appFetch(appUrl(path));
      const policy = directivesOf(response.headers.get("content-security-policy"));
      expect(policy.has("style-src-attr"), path).toBe(false);
    }
  });

  it("serves the app manifest and the icons before sign-in", async () => {
    const manifest = await appFetch(appUrl("/manifest.webmanifest"));
    expect(manifest.headers.get("content-type")).toContain("application/manifest+json");
    const { name, start_url, icons } = webAppManifestSchema.parse(await manifest.json());
    expect(name).toBe(config.appName);
    expect(start_url).toBe("/");
    expect(icons.map(({ src }) => new URL(src, appUrl("/")).pathname)).toStrictEqual([
      "/app-icon.png",
      "/app-icon.svg",
    ]);
    for (const { src, type } of icons) {
      const icon = await appFetch(appUrl(src));
      expect(icon.headers.get("content-type")).toBe(type);
      expect(icon.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

      const otherVersion = await appFetch(appUrl(src.replace(/\?.*/, "?v=0000000000000000")));
      expect(otherVersion.status).toBe(200);
      expect(otherVersion.headers.get("cache-control")).toBe("public, max-age=3600");
    }

    for (const path of ["/icon.png", "/app-icon.png", "/link-preview.png"]) {
      const png = await appFetch(appUrl(path));
      expect(png.headers.get("content-type")).toBe("image/png");
      expect((await png.bytes()).slice(0, 8).toHex()).toBe("89504e470d0a1a0a");
    }
    const svg = await appFetch(appUrl("/app-icon.svg"));
    expect(svg.headers.get("content-type")).toBe("image/svg+xml");
    await expect(svg.text()).resolves.toContain("<svg");
  });

  it("the bare origin leads to the signed-in person's org, after signing in", async () => {
    const signedOut = await appFetch(appUrl("/"), { redirect: "manual" });
    expect(signedOut.status).toBe(303);
    expect(signedOut.headers.get("location")).toBe(appUrl(signInPath("/")).href);

    const alice = await signIn("alice@example.com");
    const { url, response } = await alice.browse(appUrl("/"));
    expect(response.status).toBe(200);
    expect(url.href).toBe(appUrl("/org/test-org").href);
  });

  it("only get and head requests reach them, and the API answers for its own paths", async () => {
    const post = await appFetch(appUrl("/"), {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(post.status).toBe(404);
    expect(post.headers.get("content-type")).not.toContain("json");

    const alice = await signIn("alice@example.com");
    const { response } = await alice.browse(appUrl("/api/no-such-endpoint"));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ code: "NOT_FOUND", status: 404 });
    const anonymous = await appFetch(appUrl("/api/no-such-endpoint"));
    expect(anonymous.status).toBe(401);
    await expect(anonymous.json()).resolves.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });

  it("responses that set no policy of their own get the strictest one", async () => {
    for (const path of [
      "/",
      "/api/me",
      "/no-such-page",
      "/.well-known/oauth-authorization-server",
    ]) {
      const response = await appFetch(appUrl(path));
      const policy = directivesOf(response.headers.get("content-security-policy"));
      expect(policy.get("default-src"), path).toStrictEqual(["'none'"]);
      expect(policy.get("frame-ancestors"), path).toStrictEqual(["'none'"]);
      expect(response.headers.get("x-content-type-options"), path).toBe("nosniff");
      expect(response.headers.get("x-frame-options"), path).toBe("DENY");
      expect(response.headers.get("cross-origin-opener-policy"), path).toBe("same-origin");
    }
    const signInSteps = [
      appUrl("/oauth/authorize"),
      appUrl("/auth/callback"),
      new Request(appUrl("/oauth/consent"), {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" },
      }),
    ];
    for (const step of signInSteps) {
      const response = await appFetch(step);
      const { pathname } = new URL(step instanceof Request ? step.url : step);
      expect(response.headers.get("cross-origin-opener-policy"), pathname).toBe("unsafe-none");
    }
  });

  it("only a public host gets HSTS, without its subdomains", async () => {
    await expect(hstsFor("https://diorama.example")).resolves.toMatch(/^max-age=\d+$/);
    await expect(hstsFor("https://localhost:4000")).resolves.toBeNull();
  });

  it("the index lists only your own dioramas, newest first", async () => {
    const alice = await signIn("alice@example.com");
    const bob = await signIn("bob@example.com");
    const older = await alice.publish("Older page");
    const newer = await alice.publish("Newer page");
    const bobs = await bob.publish("Bob's page");

    const listed = await listIndex(alice.principal, {});
    if (listed.outcome !== "listed") throw new Error(`Listing failed: ${listed.outcome}`);
    const ids = listed.library.dioramas.map((diorama) => diorama.id);
    expect(ids).toContain(typeId("dio", newer.id));
    expect(ids.indexOf(typeId("dio", newer.id))).toBeLessThan(ids.indexOf(typeId("dio", older.id)));
    expect(ids).not.toContain(typeId("dio", bobs.id));

    const searched = await listIndex(alice.principal, { q: "NEWER page" });
    expect(searched).toMatchObject({
      library: { query: "NEWER page", dioramas: [{ id: typeId("dio", newer.id) }] },
    });
    const blank = await listIndex(alice.principal, { q: " " });
    expect(blank).not.toHaveProperty("library.query");
    const beyond = await listIndex(alice.principal, { page: 2 });
    expect(beyond).toMatchObject({ library: { dioramas: [], has_next: false } });
    expect(beyond).not.toHaveProperty("library.pinned_dioramas");
  });

  it("thumbnails answer only image requests from someone who may read the diorama", async () => {
    const alice = await signIn("alice@example.com");
    const svg = "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>";
    const created = await dioramasFor(alice.principal).create({
      files: [
        {
          path: "index.html",
          content: utf8.encode(
            '<title>Cover</title><meta property="og:image" content="cover.svg">',
          ),
        },
        { path: "cover.svg", content: utf8.encode(svg) },
      ],
    });
    if (created.outcome !== "published") throw new Error("Publishing failed");
    const { id, currentVersion } = created.diorama;
    const url = appUrl(thumbnailPath(typeId("dio", id), typeId("ver", currentVersion.id)));
    const asImage = { headers: { "sec-fetch-dest": "image", "sec-fetch-site": "same-origin" } };

    const { response } = await alice.browse(url, asImage);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(
      directivesOf(response.headers.get("content-security-policy")).get("sandbox"),
    ).toStrictEqual([]);
    await expect(response.text()).resolves.toBe(svg);

    const etag = response.headers.get("etag") ?? "";
    const cached = await alice.browse(url, {
      headers: { ...asImage.headers, "if-none-match": etag },
    });
    expect(cached.response.status).toBe(304);

    const opened = await alice.browse(url, {
      headers: { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" },
    });
    expect(opened.response.status).toBe(404);

    const bob = await signIn("bob@example.com");
    expect((await bob.browse(url, asImage)).response.status).toBe(404);

    const republished = await dioramasFor(alice.principal).publishChanges({
      dioramaId: id,
      baseVersionId: currentVersion.id,
      files: [{ path: "site.css", content: new TextEncoder().encode("") }],
    });
    expect(republished.outcome).toBe("published");
    expect((await alice.browse(url, asImage)).response.status).toBe(404);
  });

  it("a download archives any version for whoever may read it, and sends others to sign in", async () => {
    const alice = await signIn("alice@example.com");
    const dioramas = dioramasFor(alice.principal);
    const created = await dioramas.create({
      files: [
        {
          path: "index.html",
          content: utf8.encode("<title>Café: Bob's (notes)</title><p>First</p>"),
        },
        { path: "css/site.css", content: utf8.encode("p{color:red}") },
      ],
    });
    if (created.outcome !== "published") throw new Error("Publishing failed");
    const { id, currentVersion: first } = created.diorama;
    const republished = await dioramas.publishChanges({
      dioramaId: id,
      baseVersionId: first.id,
      files: [{ path: "index.html", content: utf8.encode("<title>Later</title>") }],
    });
    expect(republished.outcome).toBe("published");
    const url = appUrl(downloadPath(testEnv.ORG_SLUG, typeId("dio", id), typeId("ver", first.id)));

    const { response } = await alice.browse(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/x-tar");
    expect(response.headers.get("content-disposition")).toBe(
      `attachment; filename="Caf_ Bob's (notes).tar"; filename*=UTF-8''Caf%C3%A9%20Bob%27s%20%28notes%29.tar`,
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    const archive = await readWholeArchive(ReadableStream.from([bytes]));
    if (archive.outcome !== "read") throw new Error("The archive couldn't be read");
    expect(archive.files.map(({ path, content }) => [path, utf8.decode(content)])).toStrictEqual([
      ["css/site.css", "p{color:red}"],
      ["index.html", "<title>Café: Bob's (notes)</title><p>First</p>"],
    ]);

    const cached = await alice.browse(url, {
      headers: { "if-none-match": response.headers.get("etag") ?? "" },
    });
    expect(cached.response.status).toBe(304);

    const bob = await signIn("bob@example.com");
    expect((await bob.browse(url)).response.status).toBe(404);
    for (const path of [
      downloadPath(testEnv.ORG_SLUG, typeId("dio", id), typeId("ver", crypto.randomUUID())),
      downloadPath("another-org", typeId("dio", id), typeId("ver", first.id)),
    ]) {
      expect((await alice.browse(appUrl(path))).response.status).toBe(404);
    }

    const anonymous = await appFetch(url, { redirect: "manual" });
    expect(anonymous.status).toBe(303);
    expect(anonymous.headers.get("location")).toBe(appUrl(signInPath(url.pathname)).href);
  });
});
