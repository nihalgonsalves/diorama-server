import { readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";

import { type OrgMember, orgUserOf, type Principal } from "@diorama-server/core/auth/principal";
import { contentLifetimes, createContentReader } from "@diorama-server/core/content/content-access";
import {
  contentEndpoints,
  createContentHosts,
  openDraftPath,
  openPath,
  openVersionPath,
  withFrameAncestors,
} from "@diorama-server/core/content/content-hosts";
import type {
  ContentGrantHolder,
  DraftRef,
  VersionRef,
} from "@diorama-server/core/content/content-store";
import { utf8 } from "@diorama-server/core/crypto/encoding";
import { generateSecret, hashSecret } from "@diorama-server/core/crypto/secrets";
import { generateToken } from "@diorama-server/core/crypto/tokens";
import type { DataStore } from "@diorama-server/core/data/data-store";
import type { Diorama } from "@diorama-server/core/dioramas/diorama-store";
import { readWholeArchive } from "@diorama-server/core/dioramas/draft-archive";
import { createHealthChecks } from "@diorama-server/core/http/health-checks";
import { jsonCodec } from "@diorama-server/core/json-codec";
import type { Services } from "@diorama-server/core/services";
import type { AccessEntry } from "@diorama-server/core/sharing/sharing-store";
import {
  accessTo,
  createTestOrg,
  endMembership,
  everyoneWith,
  expireDraft,
  personWith,
  shareDiorama,
  signInNow,
  signInTestMember,
  createTestServices,
} from "@diorama-server/core/testing";
import { typeId } from "@diorama-server/core/type-ids";
import { beginNonceParam } from "@diorama-server/protocol/content-host";
import {
  dataEndpoints,
  documentReadSchema,
  meSchema,
  queryReadSchema,
  readFailedEvent,
  snapshotEvent,
  writeResultSchema,
} from "@diorama-server/protocol/data-api";
import type { FrameAncestors } from "@diorama-server/protocol/frame-ancestors";
import {
  currentVersionEvent,
  currentVersionSchema,
  versionsEndpoint,
} from "@diorama-server/protocol/versions-api";
import { s3EnvSchema } from "@diorama-server/storage-s3/config";
import { createS3FileStore } from "@diorama-server/storage-s3/file-store";
import { useFreshStorage } from "@diorama-server/storage-tests/test-storage";
import { beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as z from "zod/mini";

import { createContentApp } from "./app.ts";
import { assetBuildParam, createBrowserAssets } from "./browser-assets.ts";
import { parseConfig } from "./config.ts";
import { createGrantCookieSealer } from "./grant-cookie.ts";
import { containmentHeaders, dioramaPagePolicy } from "./headers.ts";
import { createMemoryRequestLimiter } from "./request-limiter.ts";

const storage = useFreshStorage();

const isoMilliseconds = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

const contentSecret = "content-test-secret-that-is-at-least-32-characters";
const env = {
  NODE_ENV: "test",
  APP_URL: "https://localhost:4000",
  CONTENT_URL: "https://content.localhost:4002",
  CONTENT_SECRET: contentSecret,
  DATABASE_URL: inject("postgresUrl"),
  S3_ENDPOINT: inject("s3Endpoint"),
  S3_BUCKET: "diorama",
  S3_ACCESS_KEY_ID: "diorama-content-dev",
  S3_SECRET_ACCESS_KEY: "diorama-content-dev-secret",
};
const config = parseConfig(env);

const s3 = s3EnvSchema.parse(env);
const readOnlyFiles = createS3FileStore(s3);
const writableFiles = createS3FileStore({
  ...s3,
  accessKeyId: "diorama-dev",
  secretAccessKey: "diorama-dev-secret",
});

const navigation = {
  "sec-fetch-site": "cross-site",
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
};
const submittedForm = { ...navigation, "sec-fetch-site": "same-origin" };
const framed = { ...navigation, "sec-fetch-dest": "iframe" };
const subresource = {
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "no-cors",
  "sec-fetch-dest": "style",
};
const crossSiteFetch = {
  "sec-fetch-site": "cross-site",
  "sec-fetch-mode": "cors",
  "sec-fetch-dest": "empty",
};

const embedHost = "embed.content.localhost:4002";

const sessionLifetime = Temporal.Duration.from({ hours: 1 });

const pageTags =
  /(?:<link rel="manifest"[^>]*>)?<link rel="stylesheet" href="(\/_diorama\/theme\.v1\.css\?v=[0-9a-f]{16})"><script src="(\/_diorama\/runtime\.v1\.js\?v=[0-9a-f]{16})"[^>]*><\/script>/g;

const splitPageTags = (body: string) => {
  const tags = [...body.matchAll(pageTags)];
  expect(tags).toHaveLength(1);
  const [tag = "", theme = "", runtime = ""] = tags[0] ?? [];
  const [before, after] = body.split(tag);
  return { tag, theme, runtime, before, after };
};

const directivesOf = (policy: string | null) =>
  new Map(
    (policy ?? "")
      .split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name !== undefined && name !== "")
      .map(([name = "", ...values]): [string, string[]] => [name, values]),
  );
const embedOrigin = `https://${embedHost}`;

const readEvents = <T>(response: Response, event: string, schema: z.ZodMiniType<T>) => {
  const events = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  if (!events) throw new Error("The stream has no body");
  let buffered = "";
  const next = async (): Promise<T | undefined> => {
    const end = buffered.indexOf("\n\n");
    if (end !== -1) {
      const [name = "", data = ""] = buffered.slice(0, end).split("\n");
      buffered = buffered.slice(end + 2);
      if (name !== `event: ${event}`) throw new Error(`Unexpected ${name}`);
      return jsonCodec(schema).parse(data.slice("data: ".length));
    }
    const { value, done } = await events.read();
    if (done) return undefined;
    buffered += value;
    return next();
  };
  return { next, stop: async () => events.cancel() };
};
const viewAncestors: FrameAncestors = [
  embedOrigin,
  "http://127.0.0.1:51686",
  "https://127.0.0.1:51685",
  "file://",
];
const viewSources = `${embedOrigin} http://127.0.0.1:51686 https://127.0.0.1:51685 file:`;

const signInToApp = async (principal: OrgMember) => {
  const sessionIdHash = hashSecret(generateSecret());
  await storage().sessions.createSession(sessionIdHash, signInNow(principal), sessionLifetime);
  return sessionIdHash;
};

const signInToMcp = async (principal: OrgMember, maxGrantsPerUser = 10) => {
  const store = storage().oauth;
  const accessToken = generateSecret();
  const ttl = Temporal.Duration.from({ hours: 1 });
  await store.createGrant(
    {
      ...signInNow(principal),
      clientId: "client",
      resource: "https://localhost:4000/mcp",
      connectionHash: hashSecret(generateSecret()),
      limits: { lifetime: ttl, startsAgainAt: "provider-confirmation" },
      sharesFromChat: false,
      sendsFeedback: true,
      maxGrantsPerUser,
    },
    {
      accessTokenHash: hashSecret(accessToken),
      accessTokenTtl: ttl,
      refreshTokenHash: hashSecret(generateSecret()),
    },
  );
  const issued = await store.getAccessToken(hashSecret(accessToken));
  if (!issued) throw new Error("The grant wasn't saved");
  return issued.grantId;
};

const appOrigin = env.APP_URL;

const inShell = (sessionIdHash: string): ContentGrantHolder => ({
  kind: "session",
  sessionIdHash,
});

const versionOf = (diorama: Diorama): VersionRef => ({
  dioramaId: diorama.id,
  versionId: diorama.currentVersion.id,
});

const grantFor = (principal: Principal, heldBy: ContentGrantHolder, diorama: Diorama) => ({
  kind: "version" as const,
  ...orgUserOf(principal),
  heldBy,
  frameAncestors: [appOrigin] satisfies FrameAncestors,
  ...versionOf(diorama),
});

const minutesAgo = (minutes: number) =>
  Temporal.Now.instant().round("second").subtract({ minutes });

const issued = (minutes: number, lifetime = contentLifetimes.grant) => {
  const issuedAt = minutesAgo(minutes);
  return { issuedAt, expiresAt: issuedAt.add(lifetime) };
};

const asCookie = (sealed: string) => `__Host-diorama-grant=${sealed}`;

const cookieNamed = (response: Response, name: string) =>
  response.headers
    .getSetCookie()
    .map((setCookie) => setCookie.split(";")[0] ?? "")
    .find((cookie) => cookie.startsWith(`${name}=`));

const bindingCookiePrefix = "__Host-diorama-binding-";

const grantCookie = (response: Response) => cookieNamed(response, "__Host-diorama-grant");

const grantFrom = async (response: Response) =>
  createGrantCookieSealer([contentSecret]).open(grantCookie(response)?.split("=")[1] ?? "");

const topLevelCookie = async (
  heldBy: ContentGrantHolder,
  principal: Principal,
  diorama: Diorama,
  times: ReturnType<typeof issued>,
) =>
  asCookie(
    await createGrantCookieSealer([contentSecret]).seal({
      ...grantFor(principal, heldBy, diorama),
      frameAncestors: undefined,
      ...times,
    }),
  );

const lifetimeOf = (grant: Awaited<ReturnType<typeof grantFrom>>) =>
  grant?.issuedAt.until(grant.expiresAt).total("minutes");

const postedMessage = async (response: Response, targetOrigin = appOrigin) => {
  const match = /parent\.postMessage\((.*), "([^"]*)"\);/.exec(await response.text());
  if (!match?.[1]) throw new Error("The page posts no message");
  expect(match[2]).toBe(targetOrigin);
  return jsonCodec(z.unknown()).parse(match[1]);
};

const createApp = (
  appConfig = config,
  data: DataStore = storage().contentServer.data,
  pingDatabase = async () => Promise.resolve(),
) =>
  createContentApp({
    config: appConfig,
    reader: createContentReader({
      content: storage().contentServer.content,
      files: readOnlyFiles,
    }),
    grants: createGrantCookieSealer([contentSecret]),
    browserAssets: createBrowserAssets({ reload: false }),
    data,
    changes: storage().contentServer.changes,
    healthChecks: createHealthChecks(pingDatabase),
    requestLimiter: createMemoryRequestLimiter(),
  });

const failToQuery = async () => Promise.reject(new Error("The database is down"));

const note = (text: string, ifVersion: number | null = null) => ({
  writes: [{ op: "set", path: `notes/${text}`, data: { text }, ifVersion }],
});

const hosts = createContentHosts({
  contentUrl: new URL(env.CONTENT_URL),
  embedUrl: new URL(`https://${embedHost}`),
});

const beginPath = (ancestors: FrameAncestors, nonce: string = crypto.randomUUID()) =>
  `${withFrameAncestors(contentEndpoints.begin, ancestors)}&${beginNonceParam}=${nonce}`;

const draftHostOf = (draft: DraftRef) => new URL(hosts.draftOrigin(draft)).host;
const notesRules = (write: string) =>
  JSON.stringify({
    version: 1,
    data: { rules: [{ path: "notes", read: "viewer", write }] },
  });

const withEtagOf = (response: Response) => ({
  ...subresource,
  "if-none-match": response.headers.get("etag") ?? "",
});

describe("the content server", () => {
  let alice: OrgMember;
  let bob: OrgMember;
  let dioramasFor: Services["dioramasFor"];
  let contentAccess: Services["contentAccess"];
  let app: ReturnType<typeof createContentApp>;

  const publish = async (
    principal: Principal,
    files: Record<string, string | Uint8Array<ArrayBuffer>>,
    replacing?: { dioramaId: string; baseVersionId: string },
  ) => {
    const newFiles = Object.entries(files).map(([path, content]) => ({
      path,
      content: typeof content === "string" ? utf8.encode(content) : content,
    }));
    const result = await (replacing === undefined
      ? dioramasFor(principal).create({ files: newFiles })
      : dioramasFor(principal).publishChanges({ ...replacing, files: newFiles }));
    if (result.outcome !== "published") throw new Error(`Publishing failed: ${result.outcome}`);
    return result.diorama;
  };

  const requestHost = async (
    host: string,
    path: string,
    {
      headers = subresource,
      cookie,
      method = "GET",
    }: { headers?: Record<string, string>; cookie?: string | undefined; method?: string } = {},
  ) =>
    app.request(`https://${host}${path}`, {
      method,
      headers: { host, ...headers, ...(cookie === undefined ? {} : { cookie }) },
    });

  const request = async (
    shown: Diorama,
    path: string,
    options?: Parameters<typeof requestHost>[2],
  ) => requestHost(new URL(hosts.versionOrigin(versionOf(shown))).host, path, options);

  const begin = async (shown: Diorama, ancestors: FrameAncestors = [appOrigin]) => {
    const nonce = crypto.randomUUID();
    const response = await request(shown, beginPath(ancestors, nonce), { headers: framed });
    const cookie = response.headers
      .getSetCookie()
      .map((setCookie) => setCookie.split(";")[0] ?? "")
      .find((setCookie) => setCookie.startsWith(bindingCookiePrefix));
    const message = await postedMessage(response, ancestors[0]);
    if (cookie === undefined) throw new Error("The begin page set no binding cookie");
    const name = cookie.slice(0, cookie.indexOf("="));
    return {
      cookie,
      name,
      nonce,
      message,
      bindingHash: hashSecret(cookie.slice(cookie.indexOf("=") + 1)),
    };
  };

  const bootstrap = async (shown: Diorama, token: string, bindingCookie?: string) =>
    request(shown, `/_diorama/v1/bootstrap?token=${token}`, {
      headers: framed,
      cookie: bindingCookie,
    });

  const beginViewing = async (
    principal: Principal,
    shown: Diorama,
    {
      heldBy,
      bindingHash,
      frameAncestors = [appOrigin],
    }: { heldBy: ContentGrantHolder; bindingHash: string; frameAncestors?: FrameAncestors },
  ) => {
    const begun = await contentAccess.beginViewing(principal, {
      ...versionOf(shown),
      heldBy,
      frameAncestors,
      bindingHash,
    });
    if (begun === undefined) throw new Error("Viewing was refused");
    return begun.token;
  };

  const signInToDiorama = async (principal: OrgMember, shown: Diorama) => {
    const sessionIdHash = await signInToApp(principal);
    const binding = await begin(shown);
    const token = await beginViewing(principal, shown, {
      heldBy: inShell(sessionIdHash),
      bindingHash: binding.bindingHash,
    });
    const cookie = grantCookie(await bootstrap(shown, token, binding.cookie));
    if (cookie === undefined) throw new Error("The bootstrap set no cookie");
    return { cookie, sessionIdHash };
  };

  const downloadToken = async (
    principal: Principal,
    shown: Diorama,
    { oauthGrantId }: { oauthGrantId: string },
  ) => {
    const download = await contentAccess.createDownloadToken(principal, {
      oauthGrantId,
      ...versionOf(shown),
    });
    if (!download) throw new Error("The download token was refused");
    return download.token;
  };

  const download = async (
    shown: Diorama,
    token: string,
    path: string,
    { method = "GET", headers = {} }: { method?: string; headers?: Record<string, string> } = {},
  ) =>
    request(shown, path, {
      headers: { authorization: `Bearer ${token}`, ...headers },
      method,
    });

  beforeAll(async () => {
    const orgId = await createTestOrg(storage());
    alice = await signInTestMember(storage(), orgId, { subject: "alice", name: "Alice" });
    bob = await signInTestMember(storage(), orgId, {
      subject: "bob",
      email: "bob@example.com",
    });

    ({ dioramasFor, contentAccess } = createTestServices(storage(), writableFiles));
    app = createApp();
  });

  it("pages read, write, query and watch their data, from their own origin only", async () => {
    const diorama = await publish(alice, {
      "index.html": "<p>Notes</p>",
      "diorama.json": JSON.stringify({
        version: 1,
        data: { rules: [{ path: "notes", read: "viewer", write: "commenter" }] },
      }),
    });
    const { cookie } = await signInToDiorama(alice, diorama);
    const host = new URL(hosts.versionOrigin(versionOf(diorama))).host;
    const sameOrigin = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
    const post = async (path: string, body: unknown, headers = sameOrigin) =>
      app.request(`https://${host}${path}`, {
        method: "POST",
        headers: { host, cookie, "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });

    const me = await app.request(`https://${host}${dataEndpoints.me}`, {
      headers: { host, cookie, ...sameOrigin },
    });
    expect(meSchema.parse(await me.json())).toStrictEqual({
      id: typeId("usr", alice.id),
      name: "Alice",
      role: "owner",
    });
    const written = await post(dataEndpoints.write, note("a"));
    expect(written.headers.get("cache-control")).toBe("no-store");
    expect(writeResultSchema.parse(await written.json())).toStrictEqual({
      outcome: "written",
      version: 1,
    });
    expect(
      documentReadSchema.parse(await (await post(dataEndpoints.get, { path: "notes/a" })).json()),
    ).toStrictEqual({
      outcome: "read",
      seq: 1,
      document: {
        path: "notes/a",
        data: { text: "a" },
        version: 1,
        createdBy: { id: typeId("usr", alice.id), name: "Alice" },
        updatedBy: { id: typeId("usr", alice.id), name: "Alice" },
        createdAt: expect.stringMatching(isoMilliseconds) as unknown,
        updatedAt: expect.stringMatching(isoMilliseconds) as unknown,
      },
    });
    await expect((await post(dataEndpoints.write, note("a"))).json()).resolves.toStrictEqual({
      outcome: "conflict",
      path: "notes/a",
      currentVersion: 1,
    });

    expect((await post(dataEndpoints.get, { path: "notes/a" }, crossSiteFetch)).status).toBe(404);
    expect(
      (
        await app.request(`https://${host}${dataEndpoints.get}`, {
          method: "POST",
          headers: { host, ...sameOrigin },
          body: JSON.stringify({ path: "notes/a" }),
        })
      ).status,
    ).toBe(404);
    expect((await post(dataEndpoints.get, { path: "notes" })).status).toBe(400);
    const statusOf = async (query: object) => {
      const response = await post(dataEndpoints.query, { collection: "notes", ...query });
      await response.body?.cancel();
      return response.status;
    };
    const statusOrderingBy = async (field: string) =>
      statusOf({ orderBy: [{ field, direction: "desc" }] });
    await expect(statusOrderingBy("$createdAt")).resolves.toBe(200);
    await expect(statusOrderingBy("$version")).resolves.toBe(400);
    const statusSince = async (value: string) =>
      statusOf({ where: [{ field: "$createdAt", op: ">=", value }] });
    await expect(statusSince("2026-01-01T00:00:00Z")).resolves.toBe(200);
    await expect(statusSince("2026-01-01")).resolves.toBe(400);
    await expect(statusSince("0001-01-01T00:00:00Z")).resolves.toBe(200);
    await expect(statusSince("0001-01-01T00:00:00+01:00")).resolves.toBe(400);
    await expect(statusSince("9999-12-31T23:59:59Z")).resolves.toBe(200);
    await expect(statusSince("9999-12-31T23:59:59-01:00")).resolves.toBe(400);
    const statusWithText = async (text: string) =>
      statusOf({ where: [{ field: "text", op: "in", value: [text] }] });
    await expect(statusWithText("😀")).resolves.toBe(200);
    await expect(statusWithText("a\0")).resolves.toBe(400);
    await expect(statusWithText("\ud83d")).resolves.toBe(400);

    const target = encodeURIComponent(JSON.stringify({ query: { collection: "notes" } }));
    const watch = await app.request(`https://${host}${dataEndpoints.watch}?target=${target}`, {
      headers: { host, cookie, ...sameOrigin },
    });
    expect(watch.headers.get("content-type")).toContain("text/event-stream");
    const { next: nextSnapshot, stop } = readEvents(watch, snapshotEvent, queryReadSchema);
    await expect(nextSnapshot()).resolves.toMatchObject({
      outcome: "read",
      seq: 1,
      documents: [{ path: "notes/a" }],
    });
    const rename = async (name: string) =>
      storage().rows.update("users", { id: alice.id }, { name });
    await rename("Alicia");
    try {
      await post(dataEndpoints.write, note("b"));
      await expect(nextSnapshot()).resolves.toMatchObject({
        seq: 2,
        documents: [
          { path: "notes/a", createdBy: { name: "Alicia" } },
          { path: "notes/b", createdBy: { name: "Alicia" } },
        ],
      });
    } finally {
      await rename("Alice");
    }
    await stop();
  });

  it("pages hear their diorama's current version from their own host, until it's deleted", async () => {
    const diorama = await publish(alice, { "index.html": "<p>One</p>" });
    const { cookie } = await signInToDiorama(alice, diorama);
    const host = new URL(hosts.versionOrigin(versionOf(diorama))).host;
    const sameOrigin = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
    const watch = async (headers: Record<string, string>) =>
      app.request(`https://${host}${versionsEndpoint}`, { headers: { host, ...headers } });

    expect((await watch({ cookie, ...crossSiteFetch })).status).toBe(404);
    expect((await watch(sameOrigin)).status).toBe(404);

    const stream = await watch({ cookie, ...sameOrigin });
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    const { next } = readEvents(stream, currentVersionEvent, currentVersionSchema);
    const nextVersion = async () => (await next())?.versionId;
    await expect(nextVersion()).resolves.toBe(typeId("ver", diorama.currentVersion.id));

    const second = await publish(
      alice,
      { "index.html": "<p>Two</p>" },
      { dioramaId: diorama.id, baseVersionId: diorama.currentVersion.id },
    );
    await expect(nextVersion()).resolves.toBe(typeId("ver", second.currentVersion.id));

    await dioramasFor(alice).delete(diorama.id);
    await expect(nextVersion()).resolves.toBeUndefined();
  });

  it("a viewer is signed in to the diorama's host and loads its files", async () => {
    const diorama = await publish(alice, {
      "index.html": '<link rel="stylesheet" href="/style.css"><h1>Hello</h1>',
      "style.css": "h1 { color: red }",
      "docs/index.html": "<p>Docs</p>",
    });

    const binding = await begin(diorama);
    expect(binding.message).toStrictEqual({
      type: "dioramas:binding",
      binding: binding.bindingHash,
      nonce: binding.nonce,
    });
    const begun = await request(diorama, beginPath([appOrigin]), { headers: framed });
    expect(begun.headers.get("cache-control")).toBe("no-store");
    const [bindingSetCookie] = begun.headers.getSetCookie();
    for (const attribute of ["Path=/", "Secure", "HttpOnly", "SameSite=None", "Partitioned"]) {
      expect(bindingSetCookie).toContain(attribute);
    }
    expect(bindingSetCookie).toContain(`Max-Age=${contentLifetimes.binding.total("seconds")}`);

    const token = await beginViewing(alice, diorama, {
      heldBy: inShell(await signInToApp(alice)),
      bindingHash: binding.bindingHash,
    });
    const bootstrapped = await bootstrap(diorama, token, binding.cookie);
    expect(bootstrapped.status).toBe(303);
    expect(bootstrapped.headers.get("location")).toBe(
      `/_diorama/v1/start?ancestor=${encodeURIComponent(appOrigin)}`,
    );
    expect(bootstrapped.headers.get("cache-control")).toBe("no-store");
    expect(cookieNamed(bootstrapped, binding.name)).toBe(`${binding.name}=`);
    const setGrant = bootstrapped.headers
      .getSetCookie()
      .find((setCookie) => setCookie.startsWith("__Host-diorama-grant="));
    for (const attribute of ["Path=/", "Secure", "HttpOnly", "SameSite=None", "Partitioned"]) {
      expect(setGrant).toContain(attribute);
    }
    expect(setGrant).toContain(`Max-Age=${contentLifetimes.grant.total("seconds")}`);
    const cookie = grantCookie(bootstrapped);

    const started = await request(diorama, "/_diorama/v1/start", { headers: framed, cookie });
    expect(started.status).toBe(303);
    expect(started.headers.get("location")).toBe("/");

    const page = await request(diorama, "/", { headers: framed, cookie });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    await expect(page.text()).resolves.toContain("<h1>Hello</h1>");

    const style = await request(diorama, "/style.css", { cookie });
    expect(style.headers.get("content-type")).toBe("text/css; charset=utf-8");
    await expect(style.text()).resolves.toBe("h1 { color: red }");

    expect(
      splitPageTags(await (await request(diorama, "/docs/", { cookie })).text()),
    ).toMatchObject({ before: "", after: "<p>Docs</p>" });

    const etag = style.headers.get("etag") ?? "";
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    const revalidated = await request(diorama, "/style.css", {
      headers: { ...subresource, "if-none-match": `"other", ${etag}` },
      cookie,
    });
    expect(revalidated.status).toBe(304);

    const head = await request(diorama, "/style.css", { cookie, method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("17");
    await expect(head.text()).resolves.toBe("");
  });

  it("clients without fetch metadata, such as preview bots, are sent to the app and read nothing", async () => {
    const diorama = await publish(alice, { "index.html": "secret", "style.css": "secret" });
    const { cookie } = await signInToDiorama(alice, diorama);
    const origins = [
      hosts.dioramaOrigin(diorama.id),
      hosts.dioramaOrigin(crypto.randomUUID()),
      hosts.versionOrigin(versionOf(diorama)),
    ];
    const nodeFetch = { "sec-fetch-mode": "cors" };
    for (const { host } of origins.map((origin) => new URL(origin))) {
      for (const path of ["/", "/missing/?token=secret"]) {
        const response = await requestHost(host, path, { headers: nodeFetch, cookie });
        expect(response.status).toBe(303);
        expect(response.headers.get("location")).toBe(appOrigin);
        expect(response.headers.getSetCookie()).toStrictEqual([]);
      }
      for (const path of ["/style.css", contentEndpoints.bootstrap]) {
        expect((await requestHost(host, path, { headers: {}, cookie })).status).toBe(404);
      }
      const otherSite = await requestHost(host, "/", { headers: crossSiteFetch, cookie });
      expect(otherSite.status).toBe(404);
    }
  });

  it("a folder's address without its slash leads to its index.html", async () => {
    const diorama = await publish(alice, {
      "index.html": "home",
      "docs/index.html": "docs",
      "docs/style.css": "p {}",
    });
    const { cookie } = await signInToDiorama(alice, diorama);

    const redirected = await request(diorama, "/docs?page=2", { headers: framed, cookie });
    expect(redirected.status).toBe(307);
    expect(redirected.headers.get("location")).toBe("/docs/?page=2");
    for (const path of ["/missing", "/missing/", "/docs/style.css/", "//docs"]) {
      expect((await request(diorama, path, { headers: framed, cookie })).status, path).not.toBe(
        307,
      );
    }
    expect((await request(diorama, "/docs", { headers: framed })).status).toBe(401);
  });

  it("a diorama's 404.html answers navigations to missing pages, and nothing else", async () => {
    const diorama = await publish(alice, { "index.html": "home", "404.html": "lost" });
    const { cookie } = await signInToDiorama(alice, diorama);

    for (const path of ["/my%20page", "/a//b"]) {
      const invalid = await request(diorama, path, { headers: framed, cookie });
      expect(invalid.status, path).toBe(404);
      expect(splitPageTags(await invalid.text()).after).toBe("lost");
    }
    const reserved = await request(diorama, "/_diorama/missing", { headers: framed, cookie });
    await expect(reserved.text()).resolves.toBe("Not found");

    const missing = await request(diorama, "/docs/missing", { headers: framed, cookie });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("etag")).toBeNull();
    expect(
      directivesOf(missing.headers.get("content-security-policy")).get("frame-ancestors"),
    ).toStrictEqual(["'self'", appOrigin]);
    expect(splitPageTags(await missing.text()).after).toBe("lost");

    const script = await request(diorama, "/missing.js", { cookie });
    expect(script.status).toBe(404);
    await expect(script.text()).resolves.toBe("Not found");
    const signedOut = await request(diorama, "/docs/missing", { headers: framed });
    expect(signedOut.status).toBe(401);
    await expect(signedOut.text()).resolves.not.toContain("lost");
  });

  it("files answer byte ranges, as video needs, and pages don't", async () => {
    const diorama = await publish(alice, { "index.html": "page", "clip.mp4": "0123456789" });
    const { cookie } = await signInToDiorama(alice, diorama);
    const part = async (headers: Record<string, string>, path = "/clip.mp4", method = "GET") => {
      const response = await request(diorama, path, {
        headers: { ...subresource, ...headers },
        cookie,
        method,
      });
      return {
        status: response.status,
        range: response.headers.get("content-range"),
        length: response.headers.get("content-length"),
        body: await response.text(),
      };
    };

    const whole = { status: 200, range: null, length: "10", body: "0123456789" };
    for (const [range, expected] of [
      ["bytes=0-1", { status: 206, range: "bytes 0-1/10", length: "2", body: "01" }],
      ["bytes=-2", { status: 206, range: "bytes 8-9/10", length: "2", body: "89" }],
      ["bytes=10-", { status: 416, range: "bytes */10", length: null, body: "" }],
      ["bytes=0-1,4-5", whole],
    ] as const) {
      await expect(part({ range }), range).resolves.toStrictEqual(expected);
    }

    const etag = (await request(diorama, "/clip.mp4", { cookie })).headers.get("etag") ?? "";
    await expect(part({ range: "bytes=0-1", "if-range": etag })).resolves.toMatchObject({
      status: 206,
    });
    await expect(part({ range: "bytes=0-1", "if-range": '"older"' })).resolves.toStrictEqual(whole);
    await expect(part({ range: "bytes=0-1" }, "/clip.mp4", "HEAD")).resolves.toMatchObject({
      status: 200,
    });
    await expect(part({ range: "bytes=0-1" }, "/")).resolves.toMatchObject({ status: 200 });
  });

  it("a bootstrap token only works in the browser holding its binding secret", async () => {
    const diorama = await publish(alice, { "index.html": "page" });
    const sessionIdHash = await signInToApp(alice);

    // An attacker's token, bound to the attacker's own secret.
    const attackers = await begin(diorama);
    const victims = await begin(diorama);
    const mint = async () =>
      beginViewing(alice, diorama, {
        heldBy: inShell(sessionIdHash),
        bindingHash: attackers.bindingHash,
      });

    expect((await bootstrap(diorama, await mint(), victims.cookie)).status).toBe(404);
    expect((await bootstrap(diorama, await mint())).status).toBe(404);
    expect((await bootstrap(diorama, await mint(), attackers.cookie)).status).toBe(303);
  });

  it("tabs framing the same diorama at once each keep their own binding", async () => {
    const diorama = await publish(alice, { "index.html": "page" });
    const sessionIdHash = await signInToApp(alice);
    const first = await begin(diorama);
    const second = await begin(diorama);
    const bothCookies = `${first.cookie}; ${second.cookie}`;

    for (const tab of [first, second]) {
      const token = await beginViewing(alice, diorama, {
        heldBy: inShell(sessionIdHash),
        bindingHash: tab.bindingHash,
      });
      expect((await bootstrap(diorama, token, bothCookies)).status).toBe(303);
    }
  });

  it("each version has its own host, where only its own grants work", async () => {
    const first = await publish(alice, { "index.html": "first" });
    const second = await publish(
      alice,
      { "index.html": "second" },
      { dioramaId: first.id, baseVersionId: first.currentVersion.id },
    );

    const pinned = await signInToDiorama(alice, first);
    const current = await signInToDiorama(alice, second);
    expect(
      splitPageTags(await (await request(first, "/", { cookie: pinned.cookie })).text()).after,
    ).toBe("first");
    expect(
      splitPageTags(await (await request(second, "/", { cookie: current.cookie })).text()).after,
    ).toBe("second");
    expect((await request(second, "/", { cookie: pinned.cookie })).status).toBe(404);
    expect((await request(first, "/", { cookie: current.cookie })).status).toBe(404);

    const binding = await begin(first);
    const forSecond = await beginViewing(alice, second, {
      heldBy: inShell(pinned.sessionIdHash),
      bindingHash: binding.bindingHash,
    });
    expect((await bootstrap(first, forSecond, binding.cookie)).status).toBe(404);
  });

  it("pages get the runtime after their doctype, with a length and tag to match", async () => {
    const html = "<!DOCTYPE html>\n<title>Ünïcode</title>";
    const diorama = await publish(alice, { "index.html": html });
    const { cookie } = await signInToDiorama(alice, diorama);

    const page = await request(diorama, "/", { cookie });
    const body = await page.text();
    expect(splitPageTags(body)).toMatchObject({
      before: "<!DOCTYPE html>",
      after: "\n<title>Ünïcode</title>",
    });
    expect(page.headers.get("content-length")).toBe(
      String(new TextEncoder().encode(body).byteLength),
    );
    const head = await request(diorama, "/", { cookie, method: "HEAD" });
    expect(head.headers.get("content-length")).toBe(page.headers.get("content-length"));
  });

  it("pages keep their bytes as stored around the runtime, whatever their encoding", async () => {
    const bom = [0xef, 0xbb, 0xbf];
    const doctype = [...utf8.encode("<!doctype html>")];
    const latin1Text = [...utf8.encode("<p>caf"), 0xe9, ...utf8.encode("</p>")];
    const diorama = await publish(alice, {
      "index.html": new Uint8Array([...bom, ...doctype, ...latin1Text]),
    });
    const { cookie } = await signInToDiorama(alice, diorama);

    const page = await request(diorama, "/", { cookie });
    const body = new Uint8Array(await page.arrayBuffer());
    const { tag } = splitPageTags(new TextDecoder("latin1").decode(body));
    expect(body).toStrictEqual(
      new Uint8Array([...bom, ...doctype, ...utf8.encode(tag), ...latin1Text]),
    );
    expect(page.headers.get("content-length")).toBe(String(body.byteLength));
  });

  it("every response carries the sandbox and isolation headers, and browsers ask again for files", async () => {
    const diorama = await publish(alice, { "index.html": "page", "style.css": "p {}" });
    const { cookie } = await signInToDiorama(alice, diorama);

    const responses = [
      await request(diorama, "/", { cookie }),
      await request(diorama, "/missing.js", { cookie }),
      await request(diorama, "/", { method: "POST" }),
      await request(diorama, "/", { headers: navigation }),
    ];
    expect(responses.map((response) => response.status)).toStrictEqual([200, 404, 405, 303]);
    const [page, ...others] = responses;
    const policy = directivesOf(page?.headers.get("content-security-policy") ?? null);
    expect(policy.get("sandbox")).toContain("allow-scripts");
    expect(policy.get("sandbox")).toContain("allow-same-origin");
    expect(policy.get("frame-ancestors")).toStrictEqual(["'self'", appOrigin]);
    expect(policy.get("default-src")).toStrictEqual(["'none'"]);
    expect(policy.get("script-src")).toContain("https://cdnjs.cloudflare.com");
    expect(policy.get("img-src")).toStrictEqual(["'self'", "data:", "blob:"]);
    expect(policy.get("connect-src")).toContain("https://cdn.jsdelivr.net");
    expect(policy.get("form-action")).toStrictEqual(["'self'"]);
    expect(others.map((other) => other.headers.get("content-security-policy"))).toStrictEqual(
      [appOrigin, "'none'", "'none'"].map(
        (framer) => `default-src 'none'; sandbox; frame-ancestors ${framer}`,
      ),
    );
    for (const response of responses) {
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
      expect(Object.fromEntries(response.headers)).toMatchObject(containmentHeaders);
      expect(response.headers.get("cache-control")).toMatch(/^(private, no-cache|no-store)$/);
      expect(response.headers.getSetCookie()).toStrictEqual([]);
    }
    expect(responses[2]?.headers.get("allow")).toBe("GET, HEAD");
    for (const path of ["/", "/style.css", "/missing.css"]) {
      const file = await request(diorama, path, { headers: subresource, cookie });
      expect(file.headers.get("cache-control"), path).toBe("private, no-cache");
    }

    const elsewhere = await app.request("https://elsewhere.example/", {
      headers: { host: "elsewhere.example" },
    });
    expect(elsewhere.status).toBe(404);
    expect(elsewhere.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("health checks answer at the server's address, and never on a diorama's host", async () => {
    const answersAt = async (server: typeof app) =>
      Promise.all(
        ["/healthz", "/livez", "/readyz"].map(async (path) => {
          const host = "10.0.0.7:4003";
          return (await server.request(`http://${host}${path}`, { headers: { host } })).status;
        }),
      );
    await expect(answersAt(app)).resolves.toStrictEqual([200, 200, 200]);
    const withoutDatabase = createApp(config, undefined, failToQuery);
    await expect(answersAt(withoutDatabase)).resolves.toStrictEqual([200, 200, 503]);

    const diorama = await publish(alice, { "index.html": "page", healthz: "the author's file" });
    const { cookie } = await signInToDiorama(alice, diorama);
    const file = await request(diorama, "/healthz", { cookie, headers: subresource });
    await expect(file.text()).resolves.toBe("the author's file");
  });

  it("bootstrap tokens are single-use, short-lived and bound to their diorama", async () => {
    const diorama = await publish(alice, { "index.html": "page" });
    const other = await publish(alice, { "index.html": "other" });
    const sessionIdHash = await signInToApp(alice);
    const binding = await begin(diorama);
    const mint = async () =>
      beginViewing(alice, diorama, {
        heldBy: inShell(sessionIdHash),
        bindingHash: binding.bindingHash,
      });

    const token = await mint();
    expect((await bootstrap(diorama, token, binding.cookie)).status).toBe(303);
    expect((await bootstrap(diorama, token, binding.cookie)).status).toBe(404);

    expect((await bootstrap(other, await mint(), binding.cookie)).status).toBe(404);

    const expired = generateSecret();
    await storage().content.saveBootstrap(
      {
        kind: "version",
        access: accessTo(alice, "read", diorama),
        versionId: diorama.currentVersion.id,
      },
      hashSecret(expired),
      {
        grant: grantFor(alice, inShell(sessionIdHash), diorama),
        binding: { kind: "browser", hash: binding.bindingHash },
      },
      Temporal.Duration.from({ seconds: -1 }),
    );
    expect((await bootstrap(diorama, expired, binding.cookie)).status).toBe(404);
    expect((await bootstrap(diorama, "", binding.cookie)).status).toBe(404);

    const unused = await mint();
    const head = await request(diorama, `/_diorama/v1/bootstrap?token=${unused}`, {
      headers: framed,
      cookie: binding.cookie,
      method: "HEAD",
    });
    expect(head.status).toBe(405);
    expect(head.headers.get("allow")).toBe("GET");
    expect((await bootstrap(diorama, unused, binding.cookie)).status).toBe(303);
  });

  it("a grant cookie only works on its own diorama, signed with a current key", async () => {
    const diorama = await publish(alice, { "index.html": "page" });
    const other = await publish(alice, { "index.html": "other" });
    const { cookie, sessionIdHash } = await signInToDiorama(alice, diorama);

    expect((await request(other, "/", { cookie })).status).toBe(404);
    expect((await request(diorama, "/", { cookie: `${cookie}x` })).status).toBe(404);

    const grant = {
      ...grantFor(alice, inShell(sessionIdHash), diorama),
      ...issued(1),
    };
    const olderSecret = "an-older-content-secret-of-32-characters";
    const signedWithOldKey = await createGrantCookieSealer([olderSecret]).seal(grant);
    const oldCookie = asCookie(signedWithOldKey);
    expect((await request(diorama, "/", { cookie: oldCookie })).status).toBe(404);

    const rotated = createGrantCookieSealer([contentSecret, olderSecret]);
    await expect(rotated.open(signedWithOldKey)).resolves.toStrictEqual(grant);
  });

  it("access ends with the app session, the diorama, or the user's access", async () => {
    const diorama = await publish(alice, { "index.html": "page" });

    const signedOut = await signInToDiorama(alice, diorama);
    await storage().sessions.deleteSession(signedOut.sessionIdHash);
    expect((await request(diorama, "/", { cookie: signedOut.cookie })).status).toBe(404);

    const bobsSession = await signInToApp(bob);
    await expect(
      contentAccess.beginViewing(bob, {
        ...versionOf(diorama),
        heldBy: inShell(bobsSession),
        frameAncestors: [appOrigin],
        bindingHash: hashSecret(generateSecret()),
      }),
    ).resolves.toBeUndefined();
    const forged = await createGrantCookieSealer([contentSecret]).seal({
      ...grantFor(bob, inShell(bobsSession), diorama),
      ...issued(1),
    });
    expect((await request(diorama, "/", { cookie: asCookie(forged) })).status).toBe(404);

    const deleted = await signInToDiorama(alice, diorama);
    await dioramasFor(alice).delete(diorama.id);
    expect((await request(diorama, "/", { cookie: deleted.cookie })).status).toBe(404);
  });

  it("a person without a membership can't open pages or download files", async () => {
    const leaver = await signInTestMember(storage(), alice.orgId, { subject: "leaver" });
    const diorama = await publish(leaver, { "index.html": "page" });
    const { cookie } = await signInToDiorama(leaver, diorama);
    const token = await downloadToken(leaver, diorama, {
      oauthGrantId: await signInToMcp(leaver),
    });
    expect((await request(diorama, "/", { cookie })).status).toBe(200);
    expect((await download(diorama, token, "/")).status).toBe(200);

    await endMembership(storage(), orgUserOf(leaver));

    expect((await request(diorama, "/", { cookie })).status).toBe(404);
    expect((await download(diorama, token, "/")).status).toBe(404);
  });

  const redeemAgentLink = async (
    host: string,
    token: string,
    headers: Record<string, string> = submittedForm,
  ) =>
    requestHost(host, `/_diorama/v1/bootstrap?token=${token}&path=%2Fdocs%2F`, {
      method: "POST",
      headers,
    });

  it("removing someone's entry ends all they hold for the diorama, at once", async () => {
    const diorama = await publish(alice, {
      "index.html": "page",
      "diorama.json": JSON.stringify({
        version: 1,
        data: { rules: [{ path: "notes", read: "viewer", write: "viewer" }] },
      }),
    });
    const share = async (entries: AccessEntry[]) =>
      shareDiorama(storage(), alice, diorama.id, entries);
    await share([personWith("viewer", bob)]);

    const host = new URL(hosts.versionOrigin(versionOf(diorama))).host;
    const ownHost = new URL(hosts.dioramaOrigin(diorama.id)).host;
    const sameOrigin = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
    const { cookie, sessionIdHash } = await signInToDiorama(bob, diorama);
    const oauthGrantId = await signInToMcp(bob);
    const token = await downloadToken(bob, diorama, { oauthGrantId });
    const openAgentLink = async (link: string) => redeemAgentLink(ownHost, link);
    const agentLink = async () => {
      const begun = await contentAccess.beginAgentOpening(bob, {
        dioramaId: diorama.id,
        oauthGrantId,
      });
      if (!begun) throw new Error("The link was refused");
      return begun.token;
    };
    const agentCookie = grantCookie(await openAgentLink(await agentLink()));
    expect((await requestHost(ownHost, "/", { cookie: agentCookie })).status).toBe(200);
    const unusedLink = await agentLink();
    const binding = await begin(diorama);
    const unusedBootstrap = await beginViewing(bob, diorama, {
      heldBy: inShell(sessionIdHash),
      bindingHash: binding.bindingHash,
    });

    const shown = await request(diorama, "/", { cookie });
    expect(shown.status).toBe(200);
    const downloaded = await download(diorama, token, "/");
    expect(downloaded.status).toBe(200);
    const target = encodeURIComponent(JSON.stringify({ query: { collection: "notes" } }));
    const watch = async (path: string) =>
      app.request(`https://${host}${path}`, { headers: { host, cookie, ...sameOrigin } });
    const data = readEvents(
      await watch(`${dataEndpoints.watch}?target=${target}`),
      snapshotEvent,
      queryReadSchema,
    );
    const versions = readEvents(
      await watch(versionsEndpoint),
      currentVersionEvent,
      currentVersionSchema,
    );
    await expect(data.next()).resolves.toMatchObject({ outcome: "read" });
    await expect(versions.next()).resolves.toBeDefined();

    await share([]);

    await expect(data.next()).resolves.toBeUndefined();
    await expect(versions.next()).resolves.toBeUndefined();
    const cached = { ...subresource, "if-none-match": shown.headers.get("etag") ?? "" };
    expect((await request(diorama, "/", { cookie, headers: cached })).status).toBe(404);
    const cachedDownload = { "if-none-match": downloaded.headers.get("etag") ?? "" };
    expect((await download(diorama, token, "/", { headers: cachedDownload })).status).toBe(404);
    expect((await download(diorama, token, contentEndpoints.archive)).status).toBe(404);
    expect((await requestHost(ownHost, "/", { cookie: agentCookie })).status).toBe(404);
    const written = await app.request(`https://${host}${dataEndpoints.write}`, {
      method: "POST",
      headers: { host, cookie, ...sameOrigin },
      body: JSON.stringify(note("late")),
    });
    expect(written.status).toBe(404);

    const lateView = grantCookie(await bootstrap(diorama, unusedBootstrap, binding.cookie));
    expect(lateView).toBeDefined();
    expect((await request(diorama, "/", { cookie: lateView })).status).toBe(404);
    const lateAgent = grantCookie(await openAgentLink(unusedLink));
    expect(lateAgent).toBeDefined();
    expect((await requestHost(ownHost, "/", { cookie: lateAgent })).status).toBe(404);
  });

  const openPage = async (through = app) => {
    const diorama = await publish(alice, {
      "index.html": "page",
      "diorama.json": JSON.stringify({
        version: 1,
        data: { rules: [{ path: "notes", read: "viewer", write: "viewer" }] },
      }),
    });
    const { cookie } = await signInToDiorama(alice, diorama);
    const host = new URL(hosts.versionOrigin(versionOf(diorama))).host;
    const headers = { host, cookie, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
    return {
      stream: async () => through.request(`https://${host}${versionsEndpoint}`, { headers }),
      watch: async () => {
        const target = encodeURIComponent(JSON.stringify({ query: { collection: "notes" } }));
        return through.request(`https://${host}${dataEndpoints.watch}?target=${target}`, {
          headers,
        });
      },
      query: async () =>
        through.request(`https://${host}${dataEndpoints.query}`, {
          method: "POST",
          headers,
          body: JSON.stringify({ collection: "notes" }),
        }),
    };
  };

  it("a page's streams and unread answers are limited, apart from the viewer's other dioramas", async () => {
    const [page, other] = await Promise.all([openPage(), openPage()]);

    const streams = await Promise.all(Array.from({ length: 50 }, page.stream));
    expect(new Set(streams.map(({ status }) => status))).toStrictEqual(new Set([200]));
    expect((await page.stream()).status).toBe(429);
    const elsewhere = await other.stream();
    expect(elsewhere.status).toBe(200);
    await Promise.all([...streams, elsewhere].map(async ({ body }) => body?.cancel()));
    const reopened = await page.stream();
    expect(reopened.status).toBe(200);
    await reopened.body?.cancel();

    const unread = await Promise.all(Array.from({ length: 10 }, page.query));
    let isWaiting = true;
    const waiting = page.query().finally(() => {
      isWaiting = false;
    });
    await expect((await other.query()).json()).resolves.toMatchObject({ outcome: "read" });
    expect(isWaiting).toBe(true);
    await expect(unread[0]?.json()).resolves.toMatchObject({ outcome: "read" });
    await expect((await waiting).json()).resolves.toMatchObject({ outcome: "read" });
    await Promise.all(unread.slice(1).map(async ({ body }) => body?.cancel()));
  });

  it("a page's requests are limited, allowed or refused, apart from other people and dioramas", async () => {
    const limitedApp = createApp();
    const [diorama, other] = await Promise.all([
      publish(alice, { "index.html": "page" }),
      publish(alice, { "index.html": "page" }),
    ]);
    const [{ cookie }, { cookie: otherCookie }] = await Promise.all([
      signInToDiorama(alice, diorama),
      signInToDiorama(alice, other),
    ]);
    const bobsCookie = asCookie(
      await createGrantCookieSealer([contentSecret]).seal({
        ...grantFor(bob, inShell(await signInToApp(bob)), diorama),
        ...issued(0),
      }),
    );
    const statusOf = async (shown: Diorama, path: string, as: string, init?: RequestInit) => {
      const { host, href } = new URL(path, hosts.versionOrigin(versionOf(shown)));
      const headers = {
        host,
        cookie: as,
        "sec-fetch-site": "same-origin",
        "sec-fetch-mode": "cors",
      };
      const response = await limitedApp.request(href, { headers, ...init });
      await response.body?.cancel();
      return response.status;
    };
    const statusesOf = async (count: number, path: string, init?: RequestInit) =>
      new Set(
        await Promise.all(
          Array.from({ length: count }, async () => statusOf(diorama, path, cookie, init)),
        ),
      );
    const query = { method: "POST", body: JSON.stringify({ collection: "notes" }) };

    await expect(statusesOf(200, "/index.html")).resolves.toStrictEqual(new Set([200]));
    await dioramasFor(alice).delete(diorama.id);
    await expect(statusesOf(150, "/index.html")).resolves.toStrictEqual(new Set([404]));
    await expect(statusesOf(150, dataEndpoints.query, query)).resolves.toStrictEqual(
      new Set([404]),
    );

    for (const path of ["/index.html", dataEndpoints.me, dataEndpoints.watch, versionsEndpoint]) {
      expect([path, await statusOf(diorama, path, cookie)]).toStrictEqual([path, 429]);
    }
    await expect(statusOf(diorama, dataEndpoints.query, cookie, query)).resolves.toBe(429);
    await expect(statusOf(diorama, "/index.html", bobsCookie)).resolves.toBe(404);
    await expect(statusOf(other, "/index.html", otherCookie)).resolves.toBe(200);
  });

  it("streams that nobody reads free their places when their grant expires", async () => {
    const diorama = await publish(alice, {
      "index.html": "page",
      "diorama.json": notesRules("viewer"),
    });
    const sessionIdHash = await signInToApp(alice);
    const host = new URL(hosts.versionOrigin(versionOf(diorama))).host;
    const headersFor = async (lifetime: Temporal.Duration) => {
      const issuedAt = Temporal.Now.instant();
      const sealed = await createGrantCookieSealer([contentSecret]).seal({
        ...grantFor(alice, inShell(sessionIdHash), diorama),
        issuedAt,
        expiresAt: issuedAt.add(lifetime),
      });
      return {
        host,
        cookie: asCookie(sealed),
        "sec-fetch-site": "same-origin",
        "sec-fetch-mode": "cors",
      };
    };
    const shortLived = await headersFor(Temporal.Duration.from({ seconds: 4 }));
    const lasting = await headersFor(contentLifetimes.grant);
    const target = encodeURIComponent(JSON.stringify({ query: { collection: "notes" } }));
    const watch = async (headers: Record<string, string>) =>
      app.request(`https://${host}${dataEndpoints.watch}?target=${target}`, { headers });

    const unread = await Promise.all(Array.from({ length: 50 }, async () => watch(shortLived)));
    expect(new Set(unread.map(({ status }) => status))).toStrictEqual(new Set([200]));
    for (const text of ["one", "two", "three"]) {
      const written = await app.request(`https://${host}${dataEndpoints.write}`, {
        method: "POST",
        headers: lasting,
        body: JSON.stringify(note(text)),
      });
      expect(written.status).toBe(200);
      await setTimeout(200);
    }
    expect((await watch(lasting)).status).toBe(429);

    await vi.waitFor(
      async () => {
        const reopened = await watch(lasting);
        await reopened.body?.cancel();
        expect(reopened.status).toBe(200);
      },
      { timeout: 6000, interval: 200 },
    );
  }, 15_000);

  it("a quiet stream sends keep-alives, which show when its page has left", async () => {
    const page = await openPage();
    const { body } = await page.watch();
    if (!body) throw new Error("The stream has no body");
    let received = "";
    for await (const text of body.pipeThrough(new TextDecoderStream())) {
      received += text;
      if (received.includes(": keep-alive\n\n")) break;
    }
    expect(received).toMatch(/^event: snapshot\n/);
  }, 10_000);

  it("page data follows a lowered role, and watches that had the old one end", async () => {
    const diorama = await publish(alice, {
      "index.html": "page",
      "diorama.json": JSON.stringify({
        version: 1,
        data: { rules: [{ path: "notes", read: "viewer", write: "editor" }] },
      }),
    });
    await shareDiorama(storage(), alice, diorama.id, [personWith("editor", bob)]);
    const { cookie } = await signInToDiorama(bob, diorama);
    const host = new URL(hosts.versionOrigin(versionOf(diorama))).host;
    const headers = { host, cookie, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
    const write = async (text: string) => {
      const response = await app.request(`https://${host}${dataEndpoints.write}`, {
        method: "POST",
        headers,
        body: JSON.stringify(note(text)),
      });
      return writeResultSchema.parse(await response.json());
    };
    const target = encodeURIComponent(JSON.stringify({ query: { collection: "notes" } }));
    const { next } = readEvents(
      await app.request(`https://${host}${dataEndpoints.watch}?target=${target}`, { headers }),
      snapshotEvent,
      queryReadSchema,
    );
    await expect(next()).resolves.toMatchObject({ documents: [] });
    await expect(write("a")).resolves.toMatchObject({ outcome: "written" });
    await expect(next()).resolves.toMatchObject({
      documents: [{ createdBy: { id: typeId("usr", bob.id), name: null } }],
    });

    await shareDiorama(storage(), alice, diorama.id, [everyoneWith("viewer")]);

    await expect(next()).resolves.toBeUndefined();
    await expect(write("b")).resolves.toStrictEqual({ outcome: "forbidden", path: "notes/b" });
    const me = await app.request(`https://${host}${dataEndpoints.me}`, { headers });
    expect(meSchema.parse(await me.json())).toStrictEqual({
      id: typeId("usr", bob.id),
      name: null,
      role: "viewer",
    });
  });

  it("a watch whose read fails says so before it ends", async () => {
    const page = await openPage(
      createApp(config, { ...storage().contentServer.data, query: failToQuery }),
    );
    const { next } = readEvents(await page.watch(), readFailedEvent, z.unknown());
    await expect(next()).resolves.toBe("unavailable");
    await expect(next()).resolves.toBeUndefined();
  });

  it("a view's grant lives as long as its MCP grant, and keeps its ancestors", async () => {
    const diorama = await publish(alice, { "index.html": "page", "raw.txt": "page" });
    const heldBy: ContentGrantHolder = { kind: "oauth", oauthGrantId: await signInToMcp(alice) };
    const binding = await begin(diorama, viewAncestors);
    const begun = await contentAccess.beginViewing(alice, {
      ...versionOf(diorama),
      heldBy,
      frameAncestors: viewAncestors,
      bindingHash: binding.bindingHash,
    });
    if (!begun) throw new Error("Viewing was refused");
    const bootstrapped = await bootstrap(diorama, begun.token, binding.cookie);
    expect(
      new URL(bootstrapped.headers.get("location") ?? "", "https://a.example").searchParams.getAll(
        "ancestor",
      ),
    ).toStrictEqual(viewAncestors);
    expect(lifetimeOf(await grantFrom(bootstrapped))).toBe(12 * 60);
    const cookie = grantCookie(bootstrapped);
    const page = await request(diorama, "/", { cookie });
    const { tag, before, after } = splitPageTags(await page.text());
    expect([before, after]).toStrictEqual(["", "page"]);
    expect(tag).toContain(`data-parent-origin="${embedOrigin}"`);

    const raw = await request(diorama, "/raw.txt", { cookie });
    expect(page.headers.get("etag")).not.toBe(raw.headers.get("etag"));
    const inShellToo = await signInToDiorama(alice, diorama);
    const shellPage = await request(diorama, "/", { cookie: inShellToo.cookie });
    expect(shellPage.headers.get("etag")).not.toBe(page.headers.get("etag"));
    expect(page.headers.get("content-security-policy")).toContain(
      `frame-ancestors 'self' ${viewSources}`,
    );

    const sealer = createGrantCookieSealer([contentSecret]);
    await expect(sealer.open(cookie?.slice(cookie.indexOf("=") + 1) ?? "")).resolves.toMatchObject({
      ...grantFor(alice, heldBy, diorama),
      frameAncestors: viewAncestors,
    });

    const bobsGrant: ContentGrantHolder = { kind: "oauth", oauthGrantId: await signInToMcp(bob) };
    const borrowed = await sealer.seal({
      ...grantFor(alice, bobsGrant, diorama),
      ...issued(1),
    });
    expect((await request(diorama, "/", { cookie: asCookie(borrowed) })).status).toBe(404);

    await signInToMcp(alice, 1);
    expect((await request(diorama, "/", { cookie })).status).toBe(404);
  });

  it("chats whose views have their own origins keep their pages when one signs in again", async () => {
    const diorama = await publish(alice, { "index.html": "page" });
    const openIn = async (chats: FrameAncestors, oauthGrantId: string, cookie?: string) => {
      const frameAncestors: FrameAncestors = [embedOrigin, ...chats];
      const binding = await begin(diorama, frameAncestors);
      const token = await beginViewing(alice, diorama, {
        heldBy: { kind: "oauth", oauthGrantId },
        bindingHash: binding.bindingHash,
        frameAncestors,
      });
      const cookies = [binding.cookie, cookie].filter((value) => value !== undefined).join("; ");
      const signedIn = grantCookie(await bootstrap(diorama, token, cookies));
      const page = await request(diorama, "/", { headers: framed, cookie: signedIn });
      const policy = page.headers.get("content-security-policy") ?? "";
      return { cookie: signedIn, framedBy: /frame-ancestors 'self' ([^;]*)/.exec(policy)?.[1] };
    };
    const connection = await signInToMcp(alice);

    const first = await openIn(["https://one.example", "https://chat.example"], connection);
    expect(first.framedBy).toBe(`${embedOrigin} https://one.example https://chat.example`);
    const second = await openIn(
      ["https://two.example", "https://chat.example"],
      connection,
      first.cookie,
    );
    expect(second.framedBy).toBe(
      `${embedOrigin} https://two.example https://chat.example https://one.example`,
    );

    let latest = second;
    for (let chat = 3; chat <= 9; chat += 1) {
      latest = await openIn(
        [`https://chat-${chat}.example`, "https://chat.example", "file://"],
        connection,
        latest.cookie,
      );
    }
    const sources = latest.framedBy?.split(" ") ?? [];
    expect(sources).toHaveLength(8);
    expect(sources).toStrictEqual(
      expect.arrayContaining([
        embedOrigin,
        "https://chat-9.example",
        "https://chat-8.example",
        "file:",
      ]),
    );
    expect(sources).not.toContain("https://one.example");

    const reconnected = await openIn(
      ["https://new.example"],
      await signInToMcp(alice),
      latest.cookie,
    );
    expect(reconnected.framedBy).toBe(`${embedOrigin} https://new.example`);
  });

  it("begin needs a nonce, may be framed only by the ancestors it names, and posts to the nearest", async () => {
    const diorama = await publish(alice, { "index.html": "page" });
    const nonceQuery = `${beginNonceParam}=${crypto.randomUUID()}`;
    const shellBegin = beginPath([appOrigin]);
    const ownOrigin = hosts.versionOrigin(versionOf(diorama));
    const ownHostname = new URL(ownOrigin).hostname;
    for (const [path, headers] of [
      [`/_diorama/v1/begin?${nonceQuery}`, framed],
      [`/_diorama/v1/begin?ancestor=https://view.example/&${nonceQuery}`, framed],
      [`/_diorama/v1/begin?ancestor=null&${nonceQuery}`, framed],
      [`/_diorama/v1/begin?ancestor=https://a.example%20'self'&${nonceQuery}`, framed],
      [beginPath(["https://chat.example"]), framed],
      [beginPath([appOrigin, "https://chat.example"]), framed],
      [beginPath([embedOrigin]), framed],
      [beginPath([embedOrigin, "file://"]), framed],
      [beginPath([embedOrigin, ownOrigin]), framed],
      [beginPath([embedOrigin, `http://${ownHostname}:443`]), framed],
      [withFrameAncestors(contentEndpoints.begin, [appOrigin]), framed],
      [beginPath([appOrigin], "not-a-uuid"), framed],
      [shellBegin, navigation],
      [shellBegin, { ...framed, "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" }],
    ] as const) {
      const refused = await request(diorama, path, { headers });
      expect(refused.status, path).toBe(404);
      expect(refused.headers.getSetCookie()).toStrictEqual([]);
      expect(refused.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    }
    const begun = await request(diorama, beginPath(viewAncestors), { headers: framed });
    expect(begun.headers.get("content-security-policy")).toContain(
      `frame-ancestors ${viewSources}`,
    );
    expect((await begin(diorama, viewAncestors)).message).toMatchObject({
      type: "dioramas:binding",
    });
  });

  it("views frame diorama hosts through the embed host's frame page", async () => {
    for (const ancestors of [
      [],
      ["file://"],
      ["https://view.example", "file://", "https://chat.example"],
      ["https://view.example", "file:"],
      ["https://view.example", "file:// *"],
    ]) {
      const refused = await requestHost(
        embedHost,
        `/_diorama/frame/v1?${new URLSearchParams(ancestors.map((origin) => ["ancestor", origin])).toString()}`,
        { headers: framed },
      );
      expect(refused.status).toBe(404);
      expect(refused.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    }

    const ancestors: FrameAncestors = ["https://sandbox.example", "app://localhost"];
    const response = await requestHost(
      embedHost,
      withFrameAncestors("/_diorama/frame/v1", ancestors),
      { headers: framed },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("frame-src https://*.content.localhost:4002;");
    expect(csp).toContain("frame-ancestors https://sandbox.example app://localhost");
    expect(csp).toMatch(/script-src 'sha256-[\w+/=]+'/);
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it("only same-origin requests and navigations are served", async () => {
    const diorama = await publish(alice, { "index.html": "page" });
    const { cookie } = await signInToDiorama(alice, diorama);
    const statusWith = async (headers: Record<string, string>) =>
      (await request(diorama, "/", { headers, cookie })).status;

    await expect(statusWith(subresource)).resolves.toBe(200);
    await expect(statusWith(framed)).resolves.toBe(200);
    await expect(statusWith({ ...navigation, "sec-fetch-site": "none" })).resolves.toBe(200);
    await expect(statusWith({ ...subresource, "sec-fetch-site": "same-site" })).resolves.toBe(404);
    await expect(statusWith({ ...subresource, "sec-fetch-site": "cross-site" })).resolves.toBe(404);
    await expect(statusWith({})).resolves.toBe(303);
    await expect(statusWith({ ...subresource, "service-worker": "script" })).resolves.toBe(404);
    await expect(statusWith({ ...subresource, "sec-fetch-dest": "serviceworker" })).resolves.toBe(
      404,
    );
  });

  it("paths are checked before any lookup", async () => {
    const diorama = await publish(alice, { "index.html": "page", "a/b.txt": "b" });
    const { cookie } = await signInToDiorama(alice, diorama);
    const statusOf = async (path: string) => (await request(diorama, path, { cookie })).status;

    await expect(statusOf("/a/b.txt")).resolves.toBe(200);
    for (const path of [
      "/a%2fb.txt",
      "/a/%2e%2e/a/b.txt%00",
      "//index.html",
      "/a//b.txt",
      "/_diorama/index.html",
    ]) {
      await expect(statusOf(path)).resolves.toBe(404);
    }

    for (const host of ["content.localhost:4002", "nope.content.localhost:4002"]) {
      expect((await requestHost(host, "/")).status, host).toBe(404);
    }
  });

  it("the diorama's own host opens its current version at top level, signing in through the app", async () => {
    const diorama = await publish(alice, { "index.html": "first", "about.html": "about" });
    const host = new URL(hosts.dioramaOrigin(diorama.id)).host;
    const sessionIdHash = await signInToApp(alice);

    const opened = await requestHost(host, "/about.html?x=1", { headers: navigation });
    expect(opened.status).toBe(303);
    const location = new URL(opened.headers.get("location") ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(
      `https://localhost:4000${openPath(diorama.id)}`,
    );
    expect(location.searchParams.get("path")).toBe("/about.html?x=1");
    const bindingCookie = cookieNamed(
      opened,
      `${bindingCookiePrefix}${location.searchParams.get("binding")?.slice(0, 16)}`,
    );
    if (bindingCookie === undefined) throw new Error("No binding cookie");
    const bindingHash = location.searchParams.get("binding") ?? "";
    expect(hashSecret(bindingCookie.slice(bindingCookie.indexOf("=") + 1))).toBe(bindingHash);

    const open = async () => {
      const begun = await contentAccess.beginOpening(alice, {
        dioramaId: diorama.id,
        heldBy: inShell(sessionIdHash),
        bindingHash,
      });
      if (!begun) throw new Error("Opening was refused");
      return `/_diorama/v1/bootstrap?token=${begun.token}&path=${encodeURIComponent("/about.html")}`;
    };
    const withoutCookies = await requestHost(host, await open(), { headers: navigation });
    expect(withoutCookies.status).toBe(403);
    await expect(withoutCookies.text()).resolves.toContain("Allow cookies");
    const bootstrapped = await requestHost(host, await open(), {
      headers: navigation,
      cookie: bindingCookie,
    });
    expect(bootstrapped.headers.get("location")).toBe("/_diorama/v1/start?path=%2Fabout.html");
    const cookie = grantCookie(bootstrapped);
    const started = await requestHost(host, bootstrapped.headers.get("location") ?? "", {
      headers: navigation,
      cookie,
    });
    expect(started.headers.get("location")).toBe("/about.html");

    const page = await requestHost(host, "/", { headers: navigation, cookie });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    const { tag, after } = splitPageTags(await page.text());
    expect(after).toBe("first");
    expect(tag).not.toContain("data-parent-origin");

    expect((await request(diorama, "/", { cookie })).status).toBe(404);
    const framedGrant = await signInToDiorama(alice, diorama);
    expect(
      (await requestHost(host, "/", { headers: navigation, cookie: framedGrant.cookie })).status,
    ).toBe(303);
    const viewing = await beginViewing(alice, diorama, {
      heldBy: inShell(sessionIdHash),
      bindingHash,
    });
    expect(
      (
        await requestHost(host, `/_diorama/v1/bootstrap?token=${viewing}`, {
          headers: navigation,
          cookie: bindingCookie,
        })
      ).status,
    ).toBe(404);
    expect((await requestHost(host, contentEndpoints.begin, { headers: framed })).status).toBe(404);

    // A missing file isn't fixed by signing in again.
    expect((await requestHost(host, "/missing.html", { headers: navigation, cookie })).status).toBe(
      404,
    );

    await publish(
      alice,
      { "index.html": "second", "new.html": "new" },
      { dioramaId: diorama.id, baseVersionId: diorama.currentVersion.id },
    );
    const stale = await requestHost(host, "/", { headers: subresource, cookie });
    expect(splitPageTags(await stale.text()).after).toBe("first");
    const moved = await requestHost(host, "/new.html", { headers: navigation, cookie });
    expect(splitPageTags(await moved.text()).after).toBe("new");
    const movedCookie = grantCookie(moved);
    const reloaded = await requestHost(host, "/", { headers: subresource, cookie: movedCookie });
    expect(splitPageTags(await reloaded.text()).after).toBe("second");

    await storage().sessions.deleteSession(sessionIdHash);
    expect((await requestHost(host, "/about.html", { headers: navigation, cookie })).status).toBe(
      303,
    );
  });

  it("every diorama can be installed from its own host, by people who can open it", async () => {
    const manifestRequest = {
      "sec-fetch-site": "same-origin",
      "sec-fetch-mode": "cors",
      "sec-fetch-dest": "manifest",
    };
    const heldBy = inShell(await signInToApp(alice));
    const openOwnHost = async (diorama: Diorama) => ({
      host: new URL(hosts.dioramaOrigin(diorama.id)).host,
      cookie: await topLevelCookie(heldBy, alice, diorama, issued(1)),
    });
    const manifestOf = async (diorama: Diorama) => {
      const { host, cookie } = await openOwnHost(diorama);
      return requestHost(host, contentEndpoints.webAppManifest, {
        headers: manifestRequest,
        cookie,
      });
    };

    const appIconFile = new URL(import.meta.resolve("@diorama-server/design-tokens/app-icon.png"));
    const plain = await publish(alice, { "index.html": "<!doctype html><title>Chores</title>" });
    const { host, cookie } = await openOwnHost(plain);
    const { tag } = splitPageTags(
      await (await requestHost(host, "/", { headers: navigation, cookie })).text(),
    );
    expect(tag).toContain(
      `<link rel="manifest" href="${contentEndpoints.webAppManifest}" crossorigin="use-credentials">`,
    );
    const manifest = await manifestOf(plain);
    expect(manifest.headers.get("content-type")).toBe("application/manifest+json");
    await expect(manifest.json()).resolves.toStrictEqual({
      name: "Chores",
      id: "/",
      start_url: "/",
      scope: "/",
      display: "standalone",
      icons: [
        {
          src: `data:image/png;base64,${await readFile(appIconFile, "base64")}`,
          sizes: "512x512",
          type: "image/png",
          purpose: "any maskable",
        },
      ],
    });

    const signedOut = await requestHost(host, contentEndpoints.webAppManifest, {
      headers: manifestRequest,
    });
    expect(signedOut.status).toBe(404);
    const framedGrant = await signInToDiorama(alice, plain);
    const versionPage = await request(plain, "/", {
      headers: framed,
      cookie: framedGrant.cookie,
    });
    expect(splitPageTags(await versionPage.text()).tag).not.toContain("manifest");
    const onVersionHost = await request(plain, contentEndpoints.webAppManifest, {
      headers: manifestRequest,
      cookie: framedGrant.cookie,
    });
    expect(onVersionHost.status).toBe(404);

    const icon = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    const customized = await publish(alice, {
      "index.html": "<title>Chores for the week</title>",
      "icons/app.svg": icon,
      "diorama.json": JSON.stringify({
        version: 1,
        app: {
          short_name: "Chores",
          display: "minimal-ui",
          theme_color: "#1a2b3c",
          icon: "icons/app.svg",
        },
      }),
    });
    await expect((await manifestOf(customized)).json()).resolves.toMatchObject({
      name: "Chores for the week",
      short_name: "Chores",
      display: "minimal-ui",
      theme_color: "#1a2b3c",
      icons: [
        { src: `data:image/svg+xml;base64,${utf8.encode(icon).toBase64()}`, type: "image/svg+xml" },
      ],
    });
  });

  it("the app can install a diorama with a link that shows only its manifest, while access lasts", async () => {
    const diorama = await publish(alice, { "index.html": "<title>Chores</title>" });
    const other = await publish(alice, { "index.html": "<title>Other</title>" });
    const hostOf = ({ id }: Diorama) => new URL(hosts.dioramaOrigin(id)).host;
    const sessionIdHash = await signInToApp(alice);
    const begun = await contentAccess.beginInstalling(alice, {
      dioramaId: diorama.id,
      heldBy: inShell(sessionIdHash),
    });
    if (!begun) throw new Error("Installing was refused");
    const fetchManifest = async (host: string, token: string) =>
      requestHost(host, `${contentEndpoints.installManifest}?token=${token}`, {
        headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" },
      });

    for (const attempt of ["first", "retry"]) {
      const response = await fetchManifest(hostOf(diorama), begun.token);
      expect(response.status, attempt).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/manifest+json");
      expect(response.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toMatchObject({
        name: "Chores",
        id: "/",
        start_url: "/",
      });
    }

    const versionHost = new URL(hosts.versionOrigin(versionOf(diorama))).host;
    for (const host of [hostOf(other), versionHost]) {
      expect((await fetchManifest(host, begun.token)).status, host).toBe(404);
    }
    expect((await fetchManifest(hostOf(diorama), generateSecret())).status).toBe(404);

    await storage().sessions.deleteSession(sessionIdHash);
    expect((await fetchManifest(hostOf(diorama), begun.token)).status).toBe(404);

    const unopenable = await contentAccess.beginInstalling(alice, {
      dioramaId: diorama.id,
      heldBy: inShell(await signInToApp(alice)),
    });
    const opened = await requestHost(
      hostOf(diorama),
      `${contentEndpoints.bootstrap}?token=${unopenable?.token}`,
      { headers: navigation },
    );
    expect(opened.status).toBe(403);
    expect(grantCookie(opened)).toBeUndefined();

    await expect(
      contentAccess.beginInstalling(bob, {
        dioramaId: diorama.id,
        heldBy: inShell(await signInToApp(bob)),
      }),
    ).resolves.toBeUndefined();
  });

  it("on the diorama's own host, page loads renew an hour-old grant through the app, and open pages keep working", async () => {
    const diorama = await publish(alice, { "index.html": "first", "page.css": "" });
    const host = new URL(hosts.dioramaOrigin(diorama.id)).host;
    const heldBy = inShell(await signInToApp(alice));
    const cookieIssued = async (times: ReturnType<typeof issued>) =>
      topLevelCookie(heldBy, alice, diorama, times);

    const old = await cookieIssued(issued(61));
    const renewing = await requestHost(host, "/?x=1", { headers: navigation, cookie: old });
    expect(renewing.status).toBe(303);
    const location = new URL(renewing.headers.get("location") ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(`${appOrigin}${openPath(diorama.id)}`);
    expect(location.searchParams.get("path")).toBe("/?x=1");
    const submitted = await requestHost(host, "/?x=1", {
      headers: { ...navigation, "sec-fetch-site": "same-origin" },
      cookie: old,
    });
    expect(submitted.headers.get("location")).toBeNull();
    await expect(submitted.text()).resolves.toContain(`location.replace("${appOrigin}`);
    expect((await requestHost(host, "/page.css", { cookie: old })).status).toBe(200);

    const tooOld = await cookieIssued(issued(12 * 60 + 1));
    expect((await requestHost(host, "/page.css", { cookie: tooOld })).status).toBe(404);

    await publish(
      alice,
      { "index.html": "second" },
      { dioramaId: diorama.id, baseVersionId: diorama.currentVersion.id },
    );
    const times = issued(50);
    const moved = await requestHost(host, "/", {
      headers: navigation,
      cookie: await cookieIssued(times),
    });
    expect(splitPageTags(await moved.text()).after).toBe("second");
    const movedGrant = await grantFrom(moved);
    expect(movedGrant).toMatchObject({ kind: "version" });
    expect(movedGrant).not.toMatchObject({ versionId: diorama.currentVersion.id });
    expect(movedGrant?.issuedAt.toString()).toBe(times.issuedAt.toString());
  });

  it("a page opened without a grant signs in again, through whoever frames it", async () => {
    const diorama = await publish(alice, { "index.html": "page" });

    const opened = await request(diorama, "/docs/?page=2", { headers: navigation });
    expect(opened.status).toBe(303);
    expect(opened.headers.get("location")).toBe(
      `https://localhost:4000${openVersionPath(versionOf(diorama))}?path=%2Fdocs%2F%3Fpage%3D2`,
    );

    const inFrame = await request(diorama, "/docs/?page=2", { headers: framed });
    expect(inFrame.status).toBe(401);
    expect(inFrame.headers.get("cache-control")).toBe("no-store");
    expect(inFrame.headers.get("content-security-policy")).toContain("frame-ancestors *");
    await expect(postedMessage(inFrame, "*")).resolves.toStrictEqual({
      type: "dioramas:grant-required",
      path: "/docs/?page=2",
    });

    expect((await request(diorama, "/")).status).toBe(404);

    const cookieRefused = await request(
      diorama,
      withFrameAncestors("/_diorama/v1/start", [appOrigin]),
      {
        headers: framed,
      },
    );
    expect(cookieRefused.status).toBe(403);
    expect(cookieRefused.headers.get("content-security-policy")).toContain(
      `frame-ancestors ${appOrigin}`,
    );
  });

  it("signing in again keeps the page and the version", async () => {
    const first = await publish(alice, { "index.html": "first" });
    await publish(
      alice,
      { "index.html": "second" },
      { dioramaId: first.id, baseVersionId: first.currentVersion.id },
    );
    const pinned = await signInToDiorama(alice, first);
    await storage().sessions.deleteSession(pinned.sessionIdHash);

    const expired = await request(first, "/", { headers: navigation, cookie: pinned.cookie });
    expect(expired.headers.get("location")).toBe(
      `https://localhost:4000${openVersionPath(versionOf(first))}?path=%2F`,
    );

    const binding = await begin(first);
    const token = await beginViewing(alice, first, {
      heldBy: inShell(await signInToApp(alice)),
      bindingHash: binding.bindingHash,
    });
    const bootstrapped = await request(
      first,
      `/_diorama/v1/bootstrap?token=${token}&path=${encodeURIComponent("/docs/?page=2")}`,
      { headers: framed, cookie: binding.cookie },
    );
    expect(bootstrapped.headers.get("location")).toBe(
      `/_diorama/v1/start?path=%2Fdocs%2F%3Fpage%3D2&ancestor=${encodeURIComponent(appOrigin)}`,
    );
    const cookie = grantCookie(bootstrapped);
    const started = await request(first, bootstrapped.headers.get("location") ?? "", {
      headers: framed,
      cookie,
    });
    expect(started.headers.get("location")).toBe("/docs/?page=2");

    for (const [elsewhere, path] of [
      ["https://evil.example/", "/"],
      ["//evil.example/x", "/"],
      ["/.//evil.example/x", "/evil.example/x"],
    ] as const) {
      const response = await request(
        first,
        `/_diorama/v1/start?path=${encodeURIComponent(elsewhere)}`,
        { headers: framed, cookie },
      );
      expect(response.headers.get("location"), elsewhere).toBe(path);
    }
  });

  it("a download token loads a version's files on the diorama's host, for HTTP clients only", async () => {
    const diorama = await publish(alice, {
      "index.html": '<link rel="stylesheet" href="style.css"><h1>Hello</h1>',
      "style.css": "h1 { color: red }",
      "docs/index.html": "<p>Docs</p>",
    });
    const token = await downloadToken(alice, diorama, {
      oauthGrantId: await signInToMcp(alice),
    });

    const page = await download(diorama, token, "/");
    expect(page.status).toBe(200);
    await expect(page.text()).resolves.toBe(
      '<link rel="stylesheet" href="style.css"><h1>Hello</h1>',
    );
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("content-security-policy")).toBe(
      "default-src 'none'; sandbox; frame-ancestors 'none'",
    );
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.getSetCookie()).toStrictEqual([]);

    await expect((await download(diorama, token, "/style.css")).text()).resolves.toBe(
      "h1 { color: red }",
    );
    await expect((await download(diorama, token, "/docs/")).text()).resolves.toBe("<p>Docs</p>");
    expect((await download(diorama, token, "/style.css", { method: "HEAD" })).status).toBe(200);
    expect((await download(diorama, token, "/missing.css")).status).toBe(404);
    expect((await download(diorama, token, "/style.css", { method: "POST" })).status).toBe(405);

    const other = await publish(alice, { "index.html": "other" });
    expect((await download(other, token, "/")).status).toBe(404);
    expect((await download(diorama, generateToken("download"), "/")).status).toBe(404);
    expect(
      (
        await request(diorama, "/style.css", {
          headers: { authorization: `Basic ${token}` },
        })
      ).status,
    ).toBe(404);

    // Browsers' requests ignore the token and need the grant cookie.
    for (const headers of [crossSiteFetch, subresource, { origin: "https://evil.example" }]) {
      expect((await download(diorama, token, "/style.css", { headers })).status).toBe(404);
    }
    expect(
      (await request(diorama, "/style.css", { headers: { authorization: `bearer ${token}` } }))
        .status,
    ).toBe(200);
  });

  it("a download token loads its version as one tar archive", async () => {
    // More files than the archive opens ahead of itself.
    const files: Record<string, string> = { "index.html": "<h1>Hello</h1>" };
    for (let index = 0; index < 6; index += 1) files[`css/${index}.css`] = `h${index} {}`;
    const diorama = await publish(alice, files);
    const token = await downloadToken(alice, diorama, {
      oauthGrantId: await signInToMcp(alice),
    });

    const archive = await download(diorama, token, contentEndpoints.archive);
    expect(archive.status).toBe(200);
    expect(archive.headers.get("content-type")).toBe("application/x-tar");
    expect(archive.headers.get("cache-control")).toBe("no-store");
    const bytes = await archive.bytes();
    expect(Number(archive.headers.get("content-length"))).toBe(bytes.byteLength);
    const read = await readWholeArchive(ReadableStream.from([bytes]));
    expect(
      read.outcome === "read" &&
        Object.fromEntries(read.files.map((file) => [file.path, utf8.decode(file.content)])),
    ).toStrictEqual(files);

    const again = await download(diorama, token, contentEndpoints.archive);
    await expect(again.bytes()).resolves.toStrictEqual(bytes);
    const head = await download(diorama, token, contentEndpoints.archive, { method: "HEAD" });
    expect([head.status, head.headers.get("content-length")]).toStrictEqual([
      200,
      String(bytes.byteLength),
    ]);
    const unchanged = await download(diorama, token, contentEndpoints.archive, {
      headers: { "if-none-match": archive.headers.get("etag") ?? "" },
    });
    expect(unchanged.status).toBe(304);

    const other = await publish(alice, { "index.html": "other" });
    expect((await download(other, token, contentEndpoints.archive)).status).toBe(404);
    expect(
      (await download(diorama, generateToken("download"), contentEndpoints.archive)).status,
    ).toBe(404);
  });

  it("a download token is for one version and ends with its MCP grant or the diorama", async () => {
    const first = await publish(alice, { "index.html": "first" });
    const second = await publish(
      alice,
      { "index.html": "second" },
      { dioramaId: first.id, baseVersionId: first.currentVersion.id },
    );
    const oauthGrantId = await signInToMcp(alice);
    const pinned = await downloadToken(alice, first, { oauthGrantId });
    const current = await downloadToken(alice, second, { oauthGrantId });
    await expect((await download(first, pinned, "/")).text()).resolves.toBe("first");
    await expect((await download(second, current, "/")).text()).resolves.toBe("second");
    expect((await download(second, pinned, "/")).status).toBe(404);

    await expect(
      contentAccess.createDownloadToken(bob, {
        oauthGrantId: await signInToMcp(bob),
        ...versionOf(first),
      }),
    ).resolves.toBeUndefined();

    const expired = generateToken("download");
    await storage().content.saveDownloadToken(
      accessTo(alice, "read", first),
      hashSecret(expired),
      { versionId: first.currentVersion.id, oauthGrantId },
      Temporal.Duration.from({ seconds: -1 }),
    );
    expect((await download(first, expired, "/")).status).toBe(404);

    await signInToMcp(alice, 1);
    expect((await download(second, current, "/")).status).toBe(404);

    const deleted = await downloadToken(alice, first, {
      oauthGrantId: await signInToMcp(alice),
    });
    await dioramasFor(alice).delete(first.id);
    expect((await download(first, deleted, "/")).status).toBe(404);
  });

  it("EMBED_URL moves the embed host off the content domain", async () => {
    const movedConfig = parseConfig({ ...env, EMBED_URL: "https://embed-dev.example.com" });
    const moved = createApp(movedConfig);
    const path = withFrameAncestors("/_diorama/frame/v1", ["https://sandbox.example"]);
    const viaHost = async (host: string) =>
      moved.request(`https://${host}${path}`, { headers: { host, ...framed } });

    expect((await viaHost("embed-dev.example.com")).status).toBe(200);
    expect((await viaHost(embedHost)).status).toBe(404);
  });

  it("PAGE_SOURCES replaces the origins pages may load from", () => {
    const customConfig = parseConfig({
      ...env,
      PAGE_SOURCES: JSON.stringify({
        script: ["https://scripts.example.com"],
        connect: ["https://api.example.com/"],
        font: [],
      }),
      VIEW_FONT_ORIGINS: "https://fonts.chat.example",
    });
    const policy = directivesOf(dioramaPagePolicy(customConfig)(undefined));
    expect(policy.get("script-src")).toStrictEqual([
      "'self'",
      "'unsafe-inline'",
      "'unsafe-eval'",
      "'wasm-unsafe-eval'",
      "https://scripts.example.com",
    ]);
    expect(policy.get("connect-src")).toStrictEqual(["'self'", "https://api.example.com"]);
    expect(policy.get("font-src")).toStrictEqual(["'self'", "data:", "https://fonts.chat.example"]);
    expect(policy.get("style-src")).toContain("https://fonts.googleapis.com");
    expect(policy.get("sandbox")).toContain("allow-scripts");
  });

  it.each([
    [undefined, ["https://assets.claude.ai"]],
    ["", []],
  ])("VIEW_FONT_ORIGINS set to %j allows %j", (VIEW_FONT_ORIGINS, expected) => {
    expect(parseConfig({ ...env, VIEW_FONT_ORIGINS }).viewFontOrigins).toStrictEqual(expected);
  });

  it("PAGE_SOURCES must be JSON naming https origins on domains", () => {
    const refused: [string, RegExp][] = [
      ["", /PAGE_SOURCES/],
      ["{script: []}", /PAGE_SOURCES/],
      [JSON.stringify({ script: ["http://cdn.example.com"] }), /PAGE_SOURCES/],
      [JSON.stringify({ connect: ["https://10.0.0.1"] }), /PAGE_SOURCES/],
    ];
    for (const [sources, error] of refused) {
      expect(() => parseConfig({ ...env, PAGE_SOURCES: sources })).toThrow(error);
    }
  });

  const editDraft = async (
    principal: OrgMember,
    { draftId, oauthGrantId }: { draftId: string; oauthGrantId: string },
    files: Record<string, string>,
  ) => {
    const edited = await dioramasFor(principal).editDraft({
      oauthGrantId,
      draftId,
      files: Object.entries(files).map(([path, text]) => ({ path, content: utf8.encode(text) })),
    });
    if (edited.outcome !== "edited") throw new Error(`Editing failed: ${edited.outcome}`);
  };

  const redeem = async (host: string, token: string, cookie?: string) =>
    requestHost(host, `/_diorama/v1/bootstrap?token=${token}`, { headers: navigation, cookie });

  const startDraft = async (
    principal: OrgMember,
    files: Record<string, string>,
    dioramaId?: string,
  ) => {
    const oauthGrantId = await signInToMcp(principal);
    const started = await dioramasFor(principal).startDraft({
      oauthGrantId,
      dioramaId,
      empty: false,
    });
    if (started.outcome !== "started") throw new Error(`Starting failed: ${started.outcome}`);
    const draft = {
      dioramaId: started.draft.dioramaId,
      draftId: started.draft.id,
      oauthGrantId,
    };
    if (Object.keys(files).length > 0) await editDraft(principal, draft, files);
    return draft;
  };

  const beginDraftSignIn = async (principal: OrgMember, draft: DraftRef) => {
    const sessionIdHash = await signInToApp(principal);
    const opened = await requestHost(draftHostOf(draft), "/", { headers: navigation });
    expect(opened.status).toBe(303);
    const location = new URL(opened.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(appOrigin + openDraftPath(draft));
    const begun = await contentAccess.beginOpeningDraft(principal, {
      dioramaId: draft.dioramaId,
      draftId: draft.draftId,
      heldBy: inShell(sessionIdHash),
      bindingHash: location.searchParams.get("binding") ?? "",
    });
    const binding = opened.headers
      .getSetCookie()
      .map((setCookie) => setCookie.split(";")[0] ?? "")
      .find((cookie) => cookie.startsWith(bindingCookiePrefix));
    return { begun, binding, sessionIdHash };
  };

  const draftStatus = async (draft: DraftRef, cookie: string) =>
    (await requestHost(draftHostOf(draft), "/", { cookie })).status;

  const signInToDraft = async (principal: OrgMember, draft: DraftRef) => {
    const { begun, binding, sessionIdHash } = await beginDraftSignIn(principal, draft);
    if (!begun) throw new Error("The preview was refused");
    const cookie = grantCookie(await redeem(draftHostOf(draft), begun.token, binding));
    if (cookie === undefined) throw new Error("The bootstrap set no cookie");
    return { cookie, sessionIdHash };
  };

  it("an agent's link names its account, and needs its page's form unless it is opened directly", async () => {
    const mallory = await signInTestMember(storage(), alice.orgId, {
      subject: "mallory",
      name: 'Mallory” <b>and "Bob',
    });
    const diorama = await publish(mallory, { "index.html": "page" });
    const host = new URL(hosts.dioramaOrigin(diorama.id)).host;
    const oauthGrantId = await signInToMcp(mallory);
    const link = await contentAccess.beginAgentOpening(mallory, {
      dioramaId: diorama.id,
      oauthGrantId,
    });
    const token = link?.token ?? "";

    for (let visit = 0; visit < 2; visit += 1) {
      const shown = await redeem(host, token);
      expect(shown.status).toBe(200);
      expect(shown.headers.getSetCookie()).toStrictEqual([]);
      expect(shown.headers.get("cache-control")).toBe("no-store");
      const policy = directivesOf(shown.headers.get("content-security-policy"));
      expect(policy.get("frame-ancestors")).toStrictEqual(["'none'"]);
      expect(policy.get("script-src")).toStrictEqual([expect.stringMatching(/^'nonce-/)]);
      const page = await shown.text();
      expect(page).toContain("“Mallory&#39; &lt;b&gt;and &#39;Bob”");
    }

    for (const headers of [
      navigation,
      { ...submittedForm, "sec-fetch-site": "same-site" },
      { ...submittedForm, "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" },
      { ...submittedForm, "sec-fetch-dest": "iframe" },
      {},
    ]) {
      const refused = await redeemAgentLink(host, token, headers);
      expect(refused.status).toBe(404);
      expect(grantCookie(refused)).toBeUndefined();
    }

    const opened = await redeemAgentLink(host, token);
    expect(opened.status).toBe(303);
    expect(opened.headers.get("location")).toBe("/_diorama/v1/start?path=%2Fdocs%2F");
    const cookie = grantCookie(opened);
    expect((await requestHost(host, "/", { cookie })).status).toBe(200);
    expect((await redeem(host, token)).status).toBe(404);
    expect((await redeemAgentLink(host, token)).status).toBe(404);

    const openDirectly = async (signedInAs?: string) => {
      const another = await contentAccess.beginAgentOpening(mallory, {
        dioramaId: diorama.id,
        oauthGrantId,
      });
      return requestHost(host, `/_diorama/v1/bootstrap?token=${another?.token ?? ""}`, {
        headers: { ...navigation, "sec-fetch-site": "none" },
        cookie: signedInAs,
      });
    };
    for (const direct of [await openDirectly(), await openDirectly(cookie)]) {
      expect(direct.status).toBe(303);
      expect(grantCookie(direct)).toBeDefined();
    }
    const someoneElse = await topLevelCookie(
      { kind: "oauth", oauthGrantId: await signInToMcp(alice) },
      alice,
      diorama,
      issued(0, contentLifetimes.agentGrant),
    );
    const kept = await openDirectly(someoneElse);
    expect(kept.status).toBe(200);
    expect(kept.headers.getSetCookie()).toStrictEqual([]);
  });

  it("an agent's link signs its browser in for 15 minutes, which new versions and open streams don't extend", async () => {
    const files = { "page.css": "", "diorama.json": notesRules("viewer") };
    const diorama = await publish(alice, { ...files, "index.html": "first" });
    const host = new URL(hosts.dioramaOrigin(diorama.id)).host;
    const draft = await startDraft(alice, {}, diorama.id);
    const { oauthGrantId } = draft;

    const link = await contentAccess.beginAgentOpening(alice, {
      dioramaId: diorama.id,
      oauthGrantId,
    });
    const redeemed = await redeemAgentLink(host, link?.token ?? "");
    expect(lifetimeOf(await grantFrom(redeemed))).toBe(15);
    const draftLink = await contentAccess.beginAgentOpeningDraft(alice, draft);
    const redeemedDraft = await redeemAgentLink(draftHostOf(draft), draftLink?.token ?? "");
    expect(lifetimeOf(await grantFrom(redeemedDraft))).toBe(15);

    const cookieWith = async (times: ReturnType<typeof issued>) =>
      topLevelCookie({ kind: "oauth", oauthGrantId }, alice, diorama, times);

    await publish(
      alice,
      { ...files, "index.html": "second" },
      { dioramaId: diorama.id, baseVersionId: diorama.currentVersion.id },
    );
    const times = issued(14, contentLifetimes.agentGrant);
    const moved = await requestHost(host, "/", {
      headers: navigation,
      cookie: await cookieWith(times),
    });
    expect(splitPageTags(await moved.text()).after).toBe("second");
    const movedGrant = await grantFrom(moved);
    expect(movedGrant?.expiresAt.toString()).toBe(times.expiresAt.toString());

    const ended = await cookieWith(issued(16, contentLifetimes.agentGrant));
    expect((await requestHost(host, "/page.css", { cookie: ended })).status).toBe(404);
    const reopened = await requestHost(host, "/", { headers: navigation, cookie: ended });
    expect(reopened.headers.get("location")).toContain(`${appOrigin}${openPath(diorama.id)}`);

    const ending = await cookieWith({
      ...times,
      expiresAt: Temporal.Now.instant().add({ seconds: 3 }),
    });
    const target = encodeURIComponent(JSON.stringify({ query: { collection: "notes" } }));
    const watch = async (path: string) =>
      requestHost(host, path, {
        headers: { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" },
        cookie: ending,
      });
    const data = readEvents(
      await watch(`${dataEndpoints.watch}?target=${target}`),
      snapshotEvent,
      queryReadSchema,
    );
    const versions = readEvents(
      await watch(versionsEndpoint),
      currentVersionEvent,
      currentVersionSchema,
    );
    await expect(data.next()).resolves.toMatchObject({ outcome: "read" });
    await expect(versions.next()).resolves.toBeDefined();
    await expect(data.next()).resolves.toBeUndefined();
    await expect(versions.next()).resolves.toBeUndefined();
  });

  describe("a draft's preview", () => {
    const sameOrigin = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };

    it("shows its author the draft's files as they are, with a version's policy", async () => {
      const diorama = await publish(alice, { "index.html": "published", "old.css": "p{}" });
      const draft = await startDraft(
        alice,
        {
          "index.html": "draft",
          "docs/index.html": "docs",
          "site.css": "a{}",
          "404.html": "missing",
        },
        diorama.id,
      );
      const { cookie } = await signInToDraft(alice, draft);
      const get = async (path: string, headers: Record<string, string> = subresource) =>
        requestHost(draftHostOf(draft), path, { headers, cookie });

      const page = await get("/", navigation);
      expect(splitPageTags(await page.text()).after).toBe("draft");
      const policy = directivesOf(page.headers.get("content-security-policy"));
      expect(policy.get("frame-ancestors")).toStrictEqual(["'self'"]);
      const version = await signInToDiorama(alice, diorama);
      const versionPolicy = directivesOf(
        (await request(diorama, "/", { cookie: version.cookie })).headers.get(
          "content-security-policy",
        ),
      );
      versionPolicy.set("frame-ancestors", ["'self'"]);
      expect(policy).toStrictEqual(versionPolicy);

      expect((await get("/docs", navigation)).headers.get("location")).toBe("/docs/");
      const sameOriginFrame = { ...framed, "sec-fetch-site": "same-origin" };
      expect(splitPageTags(await (await get("/docs/", sameOriginFrame)).text()).after).toBe("docs");
      const missing = await get("/nothing", navigation);
      expect(missing.status).toBe(404);
      expect(splitPageTags(await missing.text()).after).toBe("missing");
      await expect((await get("/old.css")).text()).resolves.toBe("p{}");
      expect((await get("/", { ...subresource, "sec-fetch-dest": "serviceworker" })).status).toBe(
        404,
      );
    });

    it("browsers store none of its answers, and old ETags don't outlive a change or the draft", async () => {
      const draft = await startDraft(alice, {
        "index.html": "page",
        "docs/index.html": "docs",
        "site.css": "a{}",
        "404.html": "missing",
      });
      const { cookie } = await signInToDraft(alice, draft);
      const get = async (path: string, headers: Record<string, string> = subresource) => {
        const response = await requestHost(draftHostOf(draft), path, { headers, cookie });
        expect(response.headers.get("cache-control"), path).toBe("no-store");
        return response;
      };

      for (const [path, headers, status] of [
        ["/", navigation, 200],
        ["/docs", navigation, 307],
        ["/nothing", navigation, 404],
        ["/nothing.css", subresource, 404],
        ["/_diorama/nothing", subresource, 404],
        ["/", crossSiteFetch, 404],
        ["/site.css", { ...subresource, range: "bytes=0-1" }, 206],
        ["/site.css", { ...subresource, range: "bytes=99-" }, 416],
      ] as const) {
        expect((await get(path, headers)).status, path).toBe(status);
      }

      const first = withEtagOf(await get("/site.css"));
      expect((await get("/site.css", first)).status).toBe(304);
      await editDraft(alice, draft, { "site.css": "b{}" });
      const changed = await get("/site.css", first);
      await expect(changed.text()).resolves.toBe("b{}");
      await expireDraft(storage(), draft.draftId);
      expect((await get("/site.css", withEtagOf(changed))).status).toBe(404);
      expect((await get("/", navigation)).status).toBe(303);
    });

    it("only its author may open it, and an editor only their own", async () => {
      const diorama = await publish(alice, { "index.html": "page" });
      await shareDiorama(storage(), alice, diorama.id, [personWith("editor", bob)]);
      const outsider = await signInTestMember(storage(), await createTestOrg(storage()), {
        subject: "alice",
      });
      const admin = await signInTestMember(storage(), alice.orgId, {
        subject: "admin",
        orgRole: "admin",
      });
      const ofAlice = await startDraft(alice, {}, diorama.id);
      for (const other of [bob, outsider, admin]) {
        expect((await beginDraftSignIn(other, ofAlice)).begun).toBeUndefined();
      }
      const ofBob = await startDraft(bob, {}, diorama.id);
      expect((await beginDraftSignIn(alice, ofBob)).begun).toBeUndefined();
      const { cookie } = await signInToDraft(bob, ofBob);
      await expect(draftStatus(ofBob, cookie)).resolves.toBe(200);

      const forged = await createGrantCookieSealer([contentSecret]).seal({
        kind: "draft",
        ...orgUserOf(bob),
        heldBy: inShell(await signInToApp(bob)),
        dioramaId: ofAlice.dioramaId,
        draftId: ofAlice.draftId,
        ...issued(1),
      });
      await expect(draftStatus(ofAlice, asCookie(forged))).resolves.toBe(404);
    });

    it.each([
      [
        "the author can no longer publish",
        async ({ dioramaId }: DraftRef) =>
          shareDiorama(storage(), alice, dioramaId, [personWith("commenter", bob)]),
      ],
      [
        "the diorama is deleted",
        async ({ dioramaId }: DraftRef) => dioramasFor(alice).delete(dioramaId),
      ],
      ["the draft expires", async ({ draftId }: DraftRef) => expireDraft(storage(), draftId)],
      [
        "the draft is published",
        async ({ draftId, oauthGrantId }: DraftRef & { oauthGrantId: string }) => {
          const published = await dioramasFor(bob).publishDraft({ oauthGrantId, draftId });
          expect(published.outcome).toBe("published");
        },
      ],
      [
        "the MCP grant that it belongs to ends",
        async ({ oauthGrantId }: { oauthGrantId: string }) =>
          storage().rows.delete("grants", { id: oauthGrantId }),
      ],
      [
        "the browser session ends",
        async (_: DraftRef, sessionIdHash: string) =>
          storage().sessions.deleteSession(sessionIdHash),
      ],
    ])("ends once %s", async (_, end) => {
      const diorama = await publish(alice, {
        "index.html": "page",
        "diorama.json": notesRules("viewer"),
      });
      await shareDiorama(storage(), alice, diorama.id, [personWith("editor", bob)]);
      const draft = await startDraft(bob, { "index.html": "changed" }, diorama.id);
      const { cookie, sessionIdHash } = await signInToDraft(bob, draft);
      await expect(draftStatus(draft, cookie)).resolves.toBe(200);

      await end(draft, sessionIdHash);

      await expect(draftStatus(draft, cookie)).resolves.toBe(404);
      const read = await requestHost(draftHostOf(draft), dataEndpoints.me, {
        headers: sameOrigin,
        cookie,
      });
      expect(read.status).toBe(404);
    });

    it("ends with the author's membership, also for a new diorama", async () => {
      const leaver = await signInTestMember(storage(), alice.orgId, { subject: "draft-leaver" });
      const draft = await startDraft(leaver, { "index.html": "page" });
      const { cookie } = await signInToDraft(leaver, draft);
      await expect(draftStatus(draft, cookie)).resolves.toBe(200);
      await endMembership(storage(), orgUserOf(leaver));
      await expect(draftStatus(draft, cookie)).resolves.toBe(404);
    });

    it("grants and links open only the host that they are for", async () => {
      const diorama = await publish(alice, { "index.html": "page" });
      const draft = await startDraft(alice, {}, diorama.id);
      const otherDraft = await startDraft(alice, {}, diorama.id);
      const ownHost = new URL(hosts.dioramaOrigin(diorama.id)).host;
      const versionHost = new URL(hosts.versionOrigin(versionOf(diorama))).host;
      const all = [ownHost, versionHost, draftHostOf(draft), draftHostOf(otherDraft)];
      const { oauthGrantId } = draft;

      const linkFor = {
        draft: async () =>
          contentAccess.beginAgentOpeningDraft(alice, {
            dioramaId: draft.dioramaId,
            draftId: draft.draftId,
            oauthGrantId,
          }),
        diorama: async () =>
          contentAccess.beginAgentOpening(alice, { dioramaId: diorama.id, oauthGrantId }),
      };
      const tokenFor = async (kind: keyof typeof linkFor) => {
        const begun = await linkFor[kind]();
        if (!begun) throw new Error("The link was refused");
        return begun.token;
      };
      const version = await signInToDiorama(alice, diorama);
      const draftToken = await tokenFor("draft");
      const opened = {
        [draftHostOf(draft)]: grantCookie(await redeemAgentLink(draftHostOf(draft), draftToken)),
        [ownHost]: grantCookie(await redeemAgentLink(ownHost, await tokenFor("diorama"))),
        [versionHost]: version.cookie,
      };
      expect((await redeemAgentLink(draftHostOf(draft), draftToken)).status).toBe(404);

      for (const [openedHost, cookie] of Object.entries(opened)) {
        for (const host of all) {
          const { status } = await requestHost(host, "/", { cookie });
          expect(status, `${openedHost} at ${host}`).toBe(host === openedHost ? 200 : 404);
        }
      }
      for (const host of all.filter((other) => other !== draftHostOf(draft))) {
        expect(grantCookie(await redeemAgentLink(host, await tokenFor("draft")))).toBeUndefined();
      }
      for (const host of [draftHostOf(draft), draftHostOf(otherDraft)]) {
        expect(grantCookie(await redeemAgentLink(host, await tokenFor("diorama")))).toBeUndefined();
      }
    });

    it("needs the browser that began signing in, and can't be framed or downloaded", async () => {
      const diorama = await publish(alice, { "index.html": "page" });
      const draft = await startDraft(alice, {}, diorama.id);
      const { begun } = await beginDraftSignIn(alice, draft);
      const unbound = await redeem(draftHostOf(draft), begun?.token ?? "");
      expect(unbound.status).toBe(403);
      expect(grantCookie(unbound)).toBeUndefined();

      const beginPage = await requestHost(draftHostOf(draft), beginPath([appOrigin]), {
        headers: framed,
      });
      expect(beginPage.status).toBe(404);
      const inFrame = await requestHost(draftHostOf(draft), "/", { headers: framed });
      expect(inFrame.status).toBe(404);

      const token = await downloadToken(alice, diorama, { oauthGrantId: draft.oauthGrantId });
      const downloaded = await requestHost(draftHostOf(draft), "/", {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(downloaded.status).toBe(404);
    });

    it.each([
      ["an existing diorama", true],
      ["a new diorama", false],
    ])("of %s has no page data", async (_, published) => {
      const rules = { "diorama.json": notesRules("viewer") };
      const diorama = published
        ? await publish(alice, { "index.html": "page", ...rules })
        : undefined;
      const draft = await startDraft(alice, { "index.html": "page", ...rules }, diorama?.id);
      const { cookie } = await signInToDraft(alice, draft);
      await expect(draftStatus(draft, cookie)).resolves.toBe(200);
      const target = encodeURIComponent(JSON.stringify({ query: { collection: "notes" } }));
      for (const path of [
        dataEndpoints.me,
        versionsEndpoint,
        `${dataEndpoints.watch}?target=${target}`,
      ]) {
        const response = await requestHost(draftHostOf(draft), path, {
          headers: sameOrigin,
          cookie,
        });
        expect(response.status).toBe(404);
      }
      for (const [path, body] of [
        [dataEndpoints.query, { collection: "notes" }],
        [dataEndpoints.write, note("a")],
      ] as const) {
        const host = draftHostOf(draft);
        const response = await app.request(`https://${host}${path}`, {
          method: "POST",
          headers: { host, cookie, ...sameOrigin },
          body: JSON.stringify(body),
        });
        expect(response.status).toBe(404);
      }
    });
  });

  it("in production, EMBED_URL must be a different site from the app", () => {
    const production = {
      ...env,
      NODE_ENV: "production",
      APP_URL: "https://diorama.example.com",
      CONTENT_URL: "https://example-content.com",
    };
    expect(() => parseConfig({ ...production, EMBED_URL: "https://embed.example.com" })).toThrow(
      /EMBED_URL/,
    );
    expect(
      parseConfig({ ...production, EMBED_URL: "https://embed.example-views.com" }).embedUrl.origin,
    ).toBe("https://embed.example-views.com");
  });

  it.each([
    "select email from users",
    "update users set name = 'Mallory'",
    "delete from diorama_contributors",
    "update diorama_contributors set kind = 'data'",
    "select granted_by from diorama_access",
    "delete from diorama_access",
    "select detail from org_events",
    "delete from org_events",
    "select report from feedback_reports",
    "delete from feedback_reports",
    "select details from feedback_details",
    "select access_version from dioramas",
    "select token_hash from drafts",
    "insert into content_bootstraps select * from content_bootstraps",
  ])("the content server's database access can't run: %s", async (statement) => {
    await expect(storage().contentServer.run(statement)).rejects.toSatisfy(
      (error) => storage().refusalIn(error) === "permission",
    );
  });

  it.each(["browser_sessions", "grants"])(
    "the content server's database access can't read whose account %s belong to",
    async (table) => {
      await expect(
        storage().contentServer.run(`select issuer, subject from ${table}`),
      ).rejects.toSatisfy((error) => storage().refusalIn(error) === "permission");
    },
  );

  it.for([
    { asset: "runtime", dest: "script", contentType: "text/javascript; charset=utf-8" },
    { asset: "theme", dest: "style", contentType: "text/css; charset=utf-8" },
  ] as const)(
    "the $asset is served to diorama hosts, cached for good at the build pages name",
    async ({ asset, dest, contentType }) => {
      const diorama = await publish(alice, { "index.html": "page" });
      const { cookie } = await signInToDiorama(alice, diorama);
      const src = splitPageTags(await (await request(diorama, "/", { cookie })).text())[asset];
      const { pathname } = new URL(src, "https://a.example");
      const headers = { ...subresource, "sec-fetch-dest": dest };

      const response = await request(diorama, src, { headers });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(contentType);
      expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      const text = await response.text();
      expect(text.length).toBeGreaterThan(0);

      for (const otherBuild of [pathname, `${pathname}?${assetBuildParam}=0000000000000000`]) {
        const other = await request(diorama, otherBuild, { headers });
        expect(other.headers.get("cache-control")).toBe("public, max-age=300");
        await expect(other.text()).resolves.toBe(text);
      }
      expect((await requestHost(embedHost, pathname, { headers: crossSiteFetch })).status).toBe(
        404,
      );
    },
  );

  it("the theme sits below the host's layer and defines the MCP Apps variables", async () => {
    const diorama = await publish(alice, { "index.html": "page" });
    const { cookie } = await signInToDiorama(alice, diorama);
    const { theme } = splitPageTags(await (await request(diorama, "/", { cookie })).text());
    const css = await (
      await request(diorama, theme, { headers: { ...subresource, "sec-fetch-dest": "style" } })
    ).text();
    expect(css.startsWith("@layer diorama-theme, diorama-host;")).toBe(true);
    expect(css).toContain("--color-text-primary:");
    expect(css).not.toContain("color-scheme");
  });
});
