import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { z } from "zod";

import { startFakeGitHub } from "../test/fake-github.ts";
import {
  answerConsent,
  approveConsent,
  consentIn,
  createBrowser,
  createClientBrowser,
  createTestOAuthClient,
  letTimePass,
  oidcSettingsOf,
  renderedPageSchema,
  requestAuthorization,
  requestRefresh,
  startServer,
  submitLogin,
  hostedTestEnv,
  dexAsGoogle,
} from "../test/testing.ts";

import { parseConfig } from "./config.ts";
import { signInAtProviderPath, signInPath } from "./shared/shell.ts";

const getDb = useTestDatabase();

const githubClient = { clientId: "github-app", clientSecret: "github-secret" };
const github = await startFakeGitHub(githubClient);

afterAll(() => {
  github.close();
});

const googleProvider = dexAsGoogle(inject("oidcIssuer"));
const githubProvider = { type: "github", ...githubClient, replacementUrl: github.url };
const configWith = (...providers: object[]) => parseConfig(hostedTestEnv(...providers));
const config = configWith(googleProvider, githubProvider);

const appUrl = (path: string) => new URL(path, config.publicUrl);
const query = async (text: string) => (await getDb().$client.query(text)).rows as unknown[];

const octocat = {
  id: 583_231,
  login: "octocat",
  emails: [
    { email: "other@example.com", primary: false, verified: true },
    { email: "octocat@example.com", primary: true, verified: true },
  ],
};
const erin = "erin@example.com";

type Browse = ReturnType<typeof createBrowser>;

const chooserIn = async (response: Response) => {
  const page = renderedPageSchema.parse(await response.json());
  expect(page.path).toBe("/auth/sign-in");
  if (!page.signIn) throw new Error("The page offers no providers");
  const { choices, reason } = page.signIn;
  return {
    reason,
    lastUsed: choices.filter(({ use }) => use === "last-used").map(({ name }) => name),
    urlOf: (provider: string) => {
      const choice = choices.find(({ name }) => name === provider);
      if (!choice) throw new Error(`The page doesn't offer ${provider}`);
      return appUrl(choice.url);
    },
  };
};

const openChooser = async (browse: Browse, url = appUrl(signInPath("/", "ask-which"))) =>
  chooserIn((await browse(url)).response);

const signInWithGitHub = async (browse: Browse, returnTo: string) => {
  const { urlOf } = await openChooser(browse, appUrl(signInPath(returnTo)));
  return browse(urlOf("GitHub"));
};

let appFetch: typeof fetch;
beforeAll(async () => {
  appFetch = await startServer(getDb, config);
});

beforeEach(async () => {
  await query("truncate users, orgs cascade");
  github.authorizations.length = 0;
  github.signInAs(octocat);
});

const connectWithGitHub = async () => {
  const oauthClient = createTestOAuthClient();
  const browse = createClientBrowser(appFetch);
  const { urlOf } = await openChooser(browse, await requestAuthorization(appFetch, oauthClient));
  const consent = await consentIn((await browse(urlOf("GitHub"))).response);
  await approveConsent(appFetch, browse, oauthClient, consent.consentId);
  return { consent };
};

describe("choosing a provider", () => {
  it("in the browser, keeps the return path and marks only the last one that finished", async () => {
    const browse = createBrowser(appFetch);
    await expect(openChooser(browse)).resolves.toMatchObject({ lastUsed: [] });

    const { url } = await signInWithGitHub(browse, "/api/me?a=1#part");
    expect(url.href).toBe(appUrl("/api/me?a=1#part").href);

    const { lastUsed, urlOf } = await openChooser(browse);
    expect(lastUsed).toStrictEqual(["GitHub"]);
    await browse(urlOf("Google"));
    await expect(openChooser(browse)).resolves.toMatchObject({ lastUsed: ["GitHub"] });

    await submitLogin(browse, urlOf("Google"), erin);
    await expect(openChooser(browse)).resolves.toMatchObject({ lastUsed: ["Google"] });
    await expect(query("select 1 from users")).resolves.toHaveLength(2);
  });

  it("for a client, names it and leads to consent, which a signed-in person sees at once", async () => {
    const authorizationUrl = await requestAuthorization(appFetch, createTestOAuthClient());
    const browse = createClientBrowser(appFetch);
    const { reason, urlOf } = await openChooser(browse, authorizationUrl);
    expect(reason).toStrictEqual({
      type: "connecting",
      client: { type: "self-chosen", name: "integration test" },
    });

    const first = await consentIn((await browse(urlOf("GitHub"))).response);
    expect(first).toMatchObject({
      provider: "GitHub",
      account: "new",
      principal: { email: "octocat@example.com", name: "octocat" },
    });

    const again = await consentIn((await browse(authorizationUrl)).response);
    expect(again).toMatchObject({ provider: "GitHub", account: "existing" });
    const { url } = await answerConsent(browse, again.consentId, "deny");
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe(authorizationUrl.searchParams.get("state"));
  });

  it("to change the account, offers both again and has GitHub ask which account", async () => {
    const browse = createClientBrowser(appFetch);
    const chooser = await openChooser(
      browse,
      await requestAuthorization(appFetch, createTestOAuthClient()),
    );
    const { consentId } = await consentIn((await browse(chooser.urlOf("GitHub"))).response);

    github.signInAs({ id: 2, login: "hubot" });
    const changing = await browse(appUrl(`/oauth/other-account?consent_id=${consentId}`));
    await openChooser(browse, changing.url);
    const change = await chooserIn(changing.response);
    const consent = await consentIn((await browse(change.urlOf("GitHub"))).response);

    expect(github.authorizations.map(({ prompt }) => prompt)).toStrictEqual([
      undefined,
      "select_account",
    ]);
    expect(consent).toMatchObject({
      account: "new",
      principal: { subject: "2", name: "hubot" },
      browser: {
        type: "signed-in-as-another",
        principal: { name: "octocat" },
        provider: "GitHub",
      },
    });
  });

  it("in the browser, has GitHub ask which account if the link to the page says so", async () => {
    const browse = createBrowser(appFetch);
    const { urlOf } = await openChooser(browse, appUrl(signInPath("/api/me", "ask-which")));
    await browse(urlOf("GitHub"));

    expect(github.authorizations.map(({ prompt }) => prompt)).toStrictEqual(["select_account"]);
  });

  it("checks the client again after the choice", async () => {
    const authorizationUrl = await requestAuthorization(appFetch, createTestOAuthClient());
    const { urlOf } = await openChooser(createBrowser(appFetch), authorizationUrl);
    const url = urlOf("GitHub");
    url.searchParams.set("redirect_uri", "https://attacker.example/callback");

    const { response } = await createBrowser(appFetch)(url);

    expect(response.status).toBe(400);
    expect(github.authorizations).toStrictEqual([]);
  });

  it("can't be made by another site", async () => {
    const { response } = await createBrowser(appFetch)(
      appUrl(signInAtProviderPath("/", "github")),
      {
        headers: { "sec-fetch-site": "cross-site" },
      },
    );

    const { urlOf } = await chooserIn(response);
    expect(urlOf("GitHub").pathname).toBe("/auth/login");
    expect(github.authorizations).toStrictEqual([]);
  });

  it("can't be made by another site for a client either", async () => {
    const authorizationUrl = await requestAuthorization(appFetch, createTestOAuthClient());
    const { urlOf } = await openChooser(createBrowser(appFetch), authorizationUrl);

    const { response } = await createBrowser(appFetch)(urlOf("GitHub"), {
      headers: { "sec-fetch-site": "cross-site" },
    });

    await expect(chooserIn(response)).resolves.toMatchObject({ reason: { type: "connecting" } });
    expect(github.authorizations).toStrictEqual([]);
  });

  it("lets only the chosen provider finish the sign-in", async () => {
    const browse = createBrowser(
      appFetch,
      (url) => url.origin === oidcSettingsOf(config).issuer.origin,
    );
    const { urlOf } = await openChooser(browse);
    const { url } = await browse(urlOf("Google"));
    const refusal = new URLSearchParams({
      state: url.searchParams.get("state") ?? "",
      error: "access_denied",
    }).toString();
    const answerFrom = async (provider: string) =>
      (await browse(appUrl(`/auth/callback/${provider}?${refusal}`))).response.text();

    await expect(answerFrom("github")).resolves.toContain("This sign-in has expired");
    await expect(answerFrom("google")).resolves.toBe("Signing in was cancelled.");
  });

  it("also happens with one provider, which isn't marked as the last used", async () => {
    const browse = createBrowser(await startServer(getDb, configWith(githubProvider)));

    const { response } = await signInWithGitHub(browse, "/api/me");

    await expect(response.json()).resolves.toMatchObject({ name: "octocat" });
    await expect(openChooser(browse)).resolves.toMatchObject({ lastUsed: [] });
  });

  it.each(["", "&provider=unknown"])(
    "a sign-in with %j as its provider asks for one",
    async (provider) => {
      const { url } = await createBrowser(appFetch)(
        appUrl(`/auth/login?return_to=/api/me${provider}`),
      );

      expect(url.href).toBe(appUrl(signInPath("/api/me")).href);
      expect(github.authorizations).toStrictEqual([]);
    },
  );
});

const people = async () => query("select name, email, email_verified from users order by name");

describe("the email address of a GitHub account", () => {
  it.each([
    { when: "the primary one is unverified", emailScope: "granted" as const },
    { when: "the person took the scope away", emailScope: "removed" as const },
  ])("is left out if $when", async ({ emailScope }) => {
    github.signInAs({
      ...octocat,
      emailScope,
      emails: [
        { email: "other@example.com", primary: false, verified: true },
        { email: "octocat@example.com", primary: true, verified: false },
      ],
    });

    const { consent } = await connectWithGitHub();

    expect(consent.principal).toMatchObject({ name: "octocat", subject: "583231" });
    expect(consent.principal.email).toBeUndefined();
  });

  it("follows each sign-in, and never joins two accounts", async () => {
    await connectWithGitHub();
    github.signInAs({ ...octocat, id: 2, login: "hubot" });
    await connectWithGitHub();
    await expect(people()).resolves.toStrictEqual([
      { name: "hubot", email: "octocat@example.com", email_verified: true },
      { name: "octocat", email: "octocat@example.com", email_verified: true },
    ]);

    github.signInAs({ ...octocat, login: "octocat-renamed", emailScope: "removed" });
    await connectWithGitHub();
    await expect(people()).resolves.toContainEqual({
      name: "octocat-renamed",
      email: null,
      email_verified: false,
    });
  });
});

it.each([
  { provider: "GitHub", login: undefined },
  { provider: "Google", login: erin },
])(
  "keeps no $provider refresh token, and access ends after 30 days without use",
  async ({ provider, login }) => {
    const oauthClient = createTestOAuthClient();
    const browse = createClientBrowser(appFetch);
    const { urlOf } = await openChooser(browse, await requestAuthorization(appFetch, oauthClient));
    const { response } =
      login === undefined
        ? await browse(urlOf(provider))
        : await submitLogin(browse, urlOf(provider), login);
    const { consentId } = await consentIn(response);
    await approveConsent(appFetch, browse, oauthClient, consentId);
    await expect(query("select sealed_refresh_token from accounts")).resolves.toStrictEqual([
      { sealed_refresh_token: null },
    ]);

    let refreshToken = oauthClient.refreshToken() ?? "";
    const refresh = async () => {
      const refreshed = await requestRefresh(appFetch, oauthClient.clientId() ?? "", refreshToken);
      const body = z.object({ refresh_token: z.string().optional() }).parse(await refreshed.json());
      refreshToken = body.refresh_token ?? refreshToken;
      return refreshed.status;
    };
    const me = async () => (await browse(appUrl("/api/me"))).response.status;
    await letTimePass(getDb(), { days: 29 });
    expect([await refresh(), await me()]).toStrictEqual([200, 200]);
    await letTimePass(getDb(), { days: 29 });
    expect([await refresh(), await me()]).toStrictEqual([200, 200]);
    await letTimePass(getDb(), { days: 30 });
    expect([await refresh(), await me()]).toStrictEqual([400, 401]);
  },
);

it("the session cookie stays for longer than 30 days, as use extends the session", async () => {
  const cookies: string[] = [];
  const browse = createBrowser(async (input, init) => {
    const response = await appFetch(input, init);
    cookies.push(...response.headers.getSetCookie());
    return response;
  });

  await signInWithGitHub(browse, "/api/me");

  const maxAge = Temporal.Duration.from({ hours: 400 * 24 }).total("seconds");
  expect(cookies.find((cookie) => cookie.includes("diorama-session="))).toContain(
    `Max-Age=${maxAge}`,
  );
});

it("removing a provider ends its accounts' browser and app access", async () => {
  let currentFetch = appFetch;
  const oauthClient = createTestOAuthClient();
  const browse = createClientBrowser(async (input, init) => currentFetch(input, init));
  const { urlOf } = await openChooser(browse, await requestAuthorization(appFetch, oauthClient));
  const { consentId } = await consentIn((await browse(urlOf("GitHub"))).response);
  await approveConsent(appFetch, browse, oauthClient, consentId);

  currentFetch = await startServer(getDb, configWith(googleProvider));

  expect((await browse(appUrl("/api/me"))).response.status).toBe(401);
  const refreshed = await requestRefresh(
    currentFetch,
    oauthClient.clientId() ?? "",
    oauthClient.refreshToken() ?? "",
  );
  expect(refreshed.status).toBe(400);
});
