import { createPostgresSessionStore } from "@diorama-server/storage-postgres/session-store";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeAll, beforeEach, expect, it } from "vitest";

import {
  config,
  createTestOAuthClient,
  signInToApp,
  signInToMcp,
  startServer,
} from "../test/testing.ts";

const getDb = useTestDatabase();
const appUrl = (path: string) => new URL(path, config.publicUrl);

const alice = "alice@example.com";
const bob = "bob@example.com";
const firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0";

let appFetch: typeof fetch;

beforeAll(async () => {
  appFetch = await startServer(getDb);
});

beforeEach(async () => {
  await getDb().$client.query("delete from browser_sessions");
});

const signIn = async (login: string, userAgent?: string) => {
  const { browse, principal } = await signInToApp(async (input, init) => {
    const headers = new Headers(init?.headers);
    if (userAgent !== undefined) headers.set("user-agent", userAgent);
    return appFetch(input, { ...init, headers });
  }, login);
  return {
    principal,
    isSignedIn: async () => (await browse(appUrl("/api/me"))).response.status === 200,
    post: async (path: string, body: object) =>
      (
        await browse(appUrl(path), {
          method: "POST",
          headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      ).response.status,
  };
};

type Browser = Awaited<ReturnType<typeof signIn>>;

const signedIn = async (browsers: Browser[]) =>
  Promise.all(browsers.map(async ({ isSignedIn }) => isSignedIn()));

const listed = async ({ id }: { id: string }) => {
  const { rows } = await getDb().$client.query<{ id_hash: string }>(
    "select id_hash from browser_sessions where user_id = $1 order by signed_in_at limit 1",
    [id],
  );
  const sessions = createPostgresSessionStore(getDb());
  return sessions.listSessions(id, rows[0]?.id_hash ?? "");
};

it("a person signs out one of their browsers, then all others, and nobody else's", async () => {
  const current = await signIn(alice, firefox);
  const second = await signIn(alice, "<b>Made up</b>/1.0");
  const third = await signIn(alice);
  const ofBob = await signIn(bob);
  const browsers = [current, second, third, ofBob];

  const sessions = await listed(current.principal);
  expect(sessions).toHaveLength(3);
  expect(sessions[0]).toMatchObject({ browser: "Linux · Firefox", isCurrent: true });
  expect(sessions.slice(1).map(({ browser }) => browser)).toStrictEqual([undefined, undefined]);
  const [bobs] = await listed(ofBob.principal);

  const signOut = async (id: string | undefined) =>
    current.post("/api/signed-in-browsers/sign-out", { id });
  await expect(signOut(bobs?.publicId)).resolves.toBe(204);
  await expect(signedIn(browsers)).resolves.toStrictEqual([true, true, true, true]);

  await expect(signOut(sessions[1]?.publicId)).resolves.toBe(204);
  await expect(signedIn(browsers)).resolves.toStrictEqual([true, true, false, true]);

  await expect(current.post("/api/signed-in-browsers/sign-out-others", {})).resolves.toBe(204);
  await expect(signedIn(browsers)).resolves.toStrictEqual([true, false, false, true]);
});

it("an agent can't sign out a person's browsers", async () => {
  const browser = await signIn(alice);
  const oauthClient = createTestOAuthClient();
  await signInToMcp(appFetch, oauthClient, alice);

  const response = await appFetch(appUrl("/api/signed-in-browsers/sign-out-others"), {
    method: "POST",
    headers: {
      authorization: `Bearer ${oauthClient.accessToken() ?? ""}`,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    },
    body: "{}",
  });

  expect(response.status).toBe(401);
  await expect(browser.isSignedIn()).resolves.toBe(true);
});
