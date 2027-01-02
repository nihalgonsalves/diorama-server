import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeEach, expect, inject, it } from "vitest";
import { z } from "zod";

import {
  approveConsent,
  callClientInfo,
  consentIn,
  createBrowser,
  createClientBrowser,
  createTestOAuthClient,
  dexAsGoogle,
  hostedTestEnv,
  renderedPageSchema,
  requestAuthorization,
  startServer,
} from "../test/testing.ts";

import { parseConfig } from "./config.ts";
import { accountDeletedPath, signInPath } from "./shared/shell.ts";

const getDb = useTestDatabase();

const openai = {
  username: "openai-review",
  password: "openai-password-of-at-least-32-characters",
  email: "openai@example.com",
};
const anthropic = {
  username: "anthropic-review",
  password: "anthropic-password-of-at-least-32-characters",
  email: "anthropic@example.com",
};

const configWith = (...logins: object[]) =>
  parseConfig(
    hostedTestEnv(dexAsGoogle(inject("persistentOidcIssuer")), { type: "static", logins }),
  );
const config = configWith(openai, anthropic);

const appUrl = (path: string) => new URL(path, config.publicUrl);
const query = async (text: string) => (await getDb().$client.query(text)).rows as unknown[];

type Browse = ReturnType<typeof createBrowser>;
type Credentials = { username: string; password: string };

beforeEach(async () => {
  await query("truncate users, orgs cascade");
});

const isCallback = (url: URL) => url.pathname === "/auth/callback/review";

const browserOver = (server: { current: typeof fetch }) =>
  createBrowser(async (input, init) => server.current(input, init));

const pageIn = async (response: Response) => renderedPageSchema.parse(await response.json());

const reviewFormIn = async (response: Response) => {
  const { reviewSignIn } = await pageIn(response);
  if (!reviewSignIn) throw new Error("The page doesn't ask for a reviewer's password");
  return reviewSignIn;
};

const openReviewForm = async (browse: Browse, start = appUrl(signInPath("/", "ask-which"))) => {
  const { signIn } = await pageIn((await browse(start)).response);
  const choice = signIn?.choices.find(({ name }) => name === "Reviewer login");
  if (!choice) throw new Error("The page offers no reviewer login");
  return reviewFormIn((await browse(appUrl(choice.url))).response);
};

const submit = async (
  browse: Browse,
  { state }: { state: string },
  { username, password }: Credentials,
) =>
  browse(appUrl("/auth/review"), {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin" },
    body: new URLSearchParams({ state, username, password }),
  });

const signIn = async (browse: Browse, credentials: Credentials) =>
  submit(browse, await openReviewForm(browse), credentials);

const statusOf = async (browse: Browse) => (await browse(appUrl("/api/me"))).response.status;

const beginDeletion = async (browse: Browse) => {
  const { response } = await browse(appUrl("/api/account-deletion/confirm-at-provider"), {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: "{}",
  });
  const { url } = z.object({ url: z.url() }).parse(await response.json());
  return reviewFormIn((await browse(new URL(url))).response);
};

it("a reviewer signs in with only a password, and finds the same account again", async () => {
  const appFetch = await startServer(getDb, config);
  const browse = createBrowser(appFetch);
  const form = await openReviewForm(browse, appUrl(signInPath("/api/me?a=1")));
  expect(form).toMatchObject({ purpose: "browser" });

  const refused = [
    { ...openai, password: anthropic.password },
    { ...openai, username: "nobody" },
  ];
  for (const credentials of refused) {
    const { response } = await submit(browse, form, credentials);
    await expect(reviewFormIn(response)).resolves.toMatchObject({ problem: "wrong-login" });
  }
  await expect(query("select 1 from users")).resolves.toHaveLength(0);

  const { url } = await submit(browse, form, openai);
  expect(url.href).toBe(appUrl("/api/me?a=1").href);
  await signIn(createBrowser(appFetch), openai);
  await signIn(createBrowser(appFetch), anthropic);
  await expect(
    query("select email, email_verified from users order by email"),
  ).resolves.toStrictEqual([
    { email: anthropic.email, email_verified: true },
    { email: openai.email, email_verified: true },
  ]);
});

it("a reviewer connects an MCP client", async () => {
  const appFetch = await startServer(getDb, config);
  const oauthClient = createTestOAuthClient();
  const browse = createClientBrowser(appFetch);
  const form = await openReviewForm(browse, await requestAuthorization(appFetch, oauthClient));

  const consent = await consentIn((await submit(browse, form, openai)).response);
  expect(consent).toMatchObject({ provider: "Reviewer login", account: "new" });
  await approveConsent(appFetch, browse, oauthClient, consent.consentId);
  await expect(callClientInfo(oauthClient, appFetch)).resolves.toMatchObject({
    principal: { email: openai.email },
  });
});

it("neither the form nor its answer works in another browser", async () => {
  const appFetch = await startServer(getDb, config);
  const browse = createBrowser(appFetch, isCallback);
  const form = await openReviewForm(browse);

  const other = createBrowser(appFetch);
  await openReviewForm(other);
  expect((await submit(other, form, openai)).response.status).toBe(400);

  const { url } = await submit(browse, form, openai);
  expect(isCallback(url)).toBe(true);
  expect((await other(url)).response.status).toBe(400);
  await expect(query("select 1 from users")).resolves.toHaveLength(0);
});

it("limits attempts per address, without stopping other addresses", async () => {
  const appFetch = await startServer(getDb, config);
  const browserAt = (address: string) =>
    createBrowser(async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("x-forwarded-for", address);
      return appFetch(input, { ...init, headers });
    });
  const browse = browserAt("192.0.2.1");
  const form = await openReviewForm(browse);
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    await submit(browse, form, { ...openai, password: "wrong" });
  }
  const { response } = await submit(browse, form, openai);
  await expect(reviewFormIn(response)).resolves.toMatchObject({ problem: "too-many-attempts" });

  const other = browserAt("192.0.2.2");
  await signIn(other, openai);
  await expect(statusOf(other)).resolves.toBe(200);
});

it("removing a login from the configuration ends its access, and no other login's", async () => {
  const appFetch = await startServer(getDb, config);
  const server = { current: appFetch };
  const ofOpenai = browserOver(server);
  const ofAnthropic = browserOver(server);
  await signIn(ofOpenai, openai);
  await signIn(ofAnthropic, anthropic);

  server.current = await startServer(getDb, configWith(anthropic));
  await expect(statusOf(ofOpenai)).resolves.toBe(401);
  await expect(statusOf(ofAnthropic)).resolves.toBe(200);
});

it("a reviewer deletes their account, which only the form that says so can confirm", async () => {
  const appFetch = await startServer(getDb, config);
  const browse = createBrowser(appFetch);
  await signIn(browse, openai);

  const abandoned = await beginDeletion(browse);
  expect(abandoned.purpose).toBe("confirm-account-deletion");
  await signIn(browse, openai);
  expect((await submit(browse, abandoned, openai)).response.status).toBe(400);
  await expect(query("select 1 from account_deletions")).resolves.toHaveLength(0);

  const { url } = await submit(browse, await beginDeletion(browse), openai);
  expect(`${url.pathname}${url.search}`).toBe(accountDeletedPath);
  await signIn(browse, openai);
  await expect(statusOf(browse)).resolves.toBe(200);
});
