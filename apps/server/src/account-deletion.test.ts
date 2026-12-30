import type { Email } from "@diorama-server/core/email/email-sender";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeAll, beforeEach, expect, inject, it } from "vitest";
import { z } from "zod";

import {
  createTestOAuthClient,
  dexAsGoogle,
  hostedTestEnv,
  postMcp,
  renderedPageSchema,
  signInToApp,
  signInToMcp,
  startServer,
  submitLogin,
} from "../test/testing.ts";

import { parseConfig } from "./config.ts";
import {
  accountDeletedPath,
  accountPath,
  confirmedAnotherAccountPath,
  signInPath,
} from "./shared/shell.ts";

const getDb = useTestDatabase();
const config = parseConfig(hostedTestEnv(dexAsGoogle(inject("persistentOidcIssuer"))));
const appUrl = (path: string) => new URL(path, config.publicUrl);
const query = async (text: string) => (await getDb().$client.query(text)).rows as unknown[];

const grace = "grace@example.com";
const heidi = "heidi@example.com";

const sent: Email[] = [];
let appFetch: typeof fetch;
beforeAll(async () => {
  appFetch = await startServer(getDb, config, undefined, undefined, async (email) => {
    sent.push(email);
    return "accepted";
  });
});

beforeEach(async () => {
  await query("truncate users, orgs cascade");
  sent.length = 0;
});

type Browse = Awaited<ReturnType<typeof signInToApp>>["browse"];

const post = async (browse: Browse, path: string) =>
  (
    await browse(appUrl(path), {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
      body: "{}",
    })
  ).response;

const beginDeletion = async (browse: Browse) => {
  const response = await post(browse, "/api/account-deletion/confirm-at-provider");
  expect(response.status).toBe(200);
  return new URL(z.object({ url: z.url() }).parse(await response.json()).url);
};

const deleteAccount = async (login: string) => {
  const { browse } = await signInToApp(appFetch, login);
  const { url } = await submitLogin(browse, await beginDeletion(browse), login);
  const reloaded = await browse(url);
  const { signIn } = renderedPageSchema.parse(await reloaded.response.json());
  expect(signIn?.reason.type).toBe("account-deleted");
  return { browse };
};

const pending = async () => query("select user_id from account_deletions");

it("a person deletes their account by confirming it at the provider", async () => {
  const other = await signInToApp(appFetch, grace);
  const oauthClient = createTestOAuthClient();
  await signInToMcp(appFetch, oauthClient, grace);

  const { browse } = await deleteAccount(grace);
  for (const browser of [browse, other.browse]) {
    expect((await browser(appUrl("/api/me"))).response.status).toBe(401);
  }
  const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  expect((await postMcp(appFetch, listTools, oauthClient.accessToken())).status).toBe(401);
  expect(sent).toMatchObject([{ to: grace, subject: "Your Diorama account was deleted" }]);
});

it("a link can't tell a signed-in person that their account is deleted", async () => {
  const { browse } = await signInToApp(appFetch, grace);
  const { url } = await browse(appUrl(accountDeletedPath));
  expect(url.pathname).toMatch(/^\/org\//);

  const { response } = await browse(appUrl(`${accountDeletedPath}&account=ask-which`));
  const { signIn } = renderedPageSchema.parse(await response.json());
  expect(signIn?.reason.type).toBe("visiting");
});

it("confirming with another account deletes neither, and creates no account", async () => {
  const { browse } = await signInToApp(appFetch, grace);
  const { url } = await submitLogin(browse, await beginDeletion(browse), heidi);
  expect(`${url.pathname}${url.search}`).toBe(confirmedAnotherAccountPath);
  await expect(pending()).resolves.toStrictEqual([]);
  await expect(query("select from users")).resolves.toHaveLength(1);
  expect(sent).toStrictEqual([]);
  expect((await browse(appUrl("/api/me"))).response.status).toBe(200);
});

it.each(["signed out", "signed in again"] as const)(
  "a confirmation doesn't count for somebody who has %s since",
  async (since) => {
    const replayed: string[] = [];
    const { browse } = await signInToApp(async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("cookie", [...replayed, headers.get("cookie") ?? ""].join("; "));
      return appFetch(input, { ...init, headers });
    }, grace);
    const beginning = await post(browse, "/api/account-deletion/confirm-at-provider");
    const [loginCookie] = beginning.headers.getSetCookie();
    const { url } = z.object({ url: z.url() }).parse(await beginning.json());
    const loginForm = await browse(new URL(url));
    if (since === "signed out") await query("delete from browser_sessions");
    else await submitLogin(browse, appUrl(signInPath("/", "ask-which")), grace);

    replayed.push(loginCookie?.split(";")[0] ?? "");
    const { response } = await browse(loginForm.url, {
      method: "POST",
      body: new URLSearchParams({ login: grace, password: "password" }),
    });
    expect(response.status).toBe(400);
    await expect(response.text()).resolves.toContain("since you started");
    await expect(pending()).resolves.toStrictEqual([]);
  },
);

it("refusing at the provider goes back to the account", async () => {
  const { browse } = await signInToApp(appFetch, grace);
  const state = (await beginDeletion(browse)).searchParams.get("state") ?? "";
  const { url } = await browse(
    appUrl(
      `/auth/callback/google?${new URLSearchParams({ state, error: "access_denied" }).toString()}`,
    ),
  );
  expect(url.pathname).toBe(accountPath);
  await expect(pending()).resolves.toStrictEqual([]);
});

it("a single organisation's members can't delete their accounts", async () => {
  const singleFetch = await startServer(getDb);
  const { browse } = await signInToApp(singleFetch, "alice@example.com");
  expect((await post(browse, "/api/account-deletion/confirm-at-provider")).status).toBe(404);
});
