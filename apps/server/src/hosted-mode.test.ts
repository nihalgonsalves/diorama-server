import { inspect } from "node:util";

import { bindingHashParam } from "@diorama-server/core/content/content-hosts";
import { hashSecret } from "@diorama-server/core/crypto/secrets";
import type { Email, EmailOutcome } from "@diorama-server/core/email/email-sender";
import { personalOrgLimits } from "@diorama-server/core/orgs/personal-org-limits";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeEach, describe, expect, inject, it } from "vitest";

import {
  callTool,
  connect,
  createTestOAuthClient,
  firstText,
  renderedPageSchema,
  signInToApp,
  signInToMcp,
  startServer,
  structured,
  hostedTestEnv,
  dexAsGoogle,
} from "../test/testing.ts";

import { parseConfig } from "./config.ts";
import { listDioramasOutputSchema, publishedSchema } from "./shared/diorama-tools.ts";
import { agentProposalSchema } from "./shared/sharing-proposals.ts";

const getDb = useTestDatabase();

const env = hostedTestEnv(dexAsGoogle(inject("persistentOidcIssuer")));
const config = parseConfig(env);

const appUrl = (path: string) => new URL(path, config.publicUrl);

const erin = "erin@example.com";
const frank = "frank@example.com";

const query = async (text: string) => (await getDb().$client.query(text)).rows as unknown[];

const people = async () =>
  query(
    "select users.id as user_id, orgs.id as org_id, slug, kind, role from users join memberships on user_id = users.id join orgs on org_id = orgs.id order by users.id",
  );

const mcpClientOf = async (appFetch: typeof fetch, login: string) => {
  const oauthClient = createTestOAuthClient();
  const { consent } = await signInToMcp(appFetch, oauthClient, login);
  return {
    oauthClient,
    principal: consent.principal,
    client: await connect(oauthClient, appFetch),
  };
};

const page = { content: "<!doctype html><title>Plan</title>" };

beforeEach(async () => {
  await query("truncate users, orgs cascade");
});

it("a first sign-in through MCP makes a personal org with its limits, which later ones find", async () => {
  const appFetch = await startServer(getDb, config);

  const { client, principal } = await mcpClientOf(appFetch, erin);
  await expect(structured(publishedSchema, client, "create_diorama", page)).resolves.toBeDefined();

  const created = await people();
  expect(created).toStrictEqual([
    {
      user_id: principal.id,
      org_id: principal.orgId,
      slug: principal.orgSlug,
      kind: "personal",
      role: "admin",
    },
  ]);
  expect(principal.groups).toStrictEqual([]);

  const again = await signInToApp(appFetch, erin);
  expect(again.principal.orgSlug).toBe(principal.orgSlug);
  await expect(people()).resolves.toStrictEqual(created);

  await query(`update org_publishes set count = ${personalOrgLimits.publishes.count}`);
  const refused = await callTool(client, "create_diorama", page);
  expect(refused.isError).toBe(true);
  expect(firstText(refused)).toContain("In a personal organisation, you can publish");
});

it("two people don't see each other's dioramas", async () => {
  const appFetch = await startServer(getDb, config);
  const ofErin = await mcpClientOf(appFetch, erin);
  const { diorama } = await structured(publishedSchema, ofErin.client, "create_diorama", page);

  const ofFrank = await mcpClientOf(appFetch, frank);
  expect(ofFrank.principal.orgId).not.toBe(ofErin.principal.orgId);
  const listed = await structured(listDioramasOutputSchema, ofFrank.client, "list_dioramas", {});
  expect(listed).toMatchObject({ dioramas: [], org_kind: "personal" });
  const opened = await callTool(ofFrank.client, "open_diorama", { diorama_id: diorama.id });
  expect(opened.isError).toBe(true);

  const openAs = async (login: string) => {
    const { browse } = await signInToApp(appFetch, login);
    const { response, url } = await browse(
      appUrl(`/open/${diorama.id}?${bindingHashParam}=${hashSecret("binding")}`),
    );
    return { status: response.status, host: url.host };
  };
  const contentHost = expect.stringContaining(config.contentUrl.host) as unknown;
  await expect(openAs(erin)).resolves.toMatchObject({ host: contentHost });
  await expect(openAs(frank)).resolves.toStrictEqual({ status: 404, host: config.publicUrl.host });
});

const github = { type: "github", clientId: "app", clientSecret: "the-secret" };

const staticProvider = (...logins: object[]) => ({ type: "static", logins });
const reviewLogin = { username: "reviewer", password: "the-secret", email: erin };
const longReviewLogin = { ...reviewLogin, password: "the-secret".repeat(4) };

const proposeAs = async ({ allowed }: { allowed: boolean }, delivery: EmailOutcome) => {
  const emails: Email[] = [];
  const appFetch = await startServer(getDb, config, undefined, undefined, async (email) => {
    emails.push(email);
    return delivery;
  });
  const oauthClient = createTestOAuthClient();
  await signInToMcp(
    appFetch,
    oauthClient,
    erin,
    undefined,
    allowed ? { shares_from_chat: "on" } : {},
  );
  const client = await connect(oauthClient, appFetch, {
    capabilities: { elicitation: { form: {} } },
    versionNegotiation: { mode: "auto" },
  });
  const prompts: string[] = [];
  client.setRequestHandler("elicitation/create", ({ params }) => {
    prompts.push(params.message);
    return { action: "accept", content: { role: "commenter" } };
  });
  const { diorama } = await structured(publishedSchema, client, "create_diorama", page);
  const heard = await structured(agentProposalSchema, client, "propose_sharing", {
    diorama_id: diorama.id,
    emails: [frank],
  });
  await client.close();
  return { emails, prompts, heard };
};

describe("inviting people from chat", () => {
  it("an allowed app hears the same whether or not the email could be sent", async () => {
    const sent = await proposeAs({ allowed: true }, "accepted");
    expect(sent.prompts).toStrictEqual([
      `Invite ${frank} to “Plan” by email? Anyone with an emailed link can accept it, and see earlier versions and all comments.`,
    ]);
    expect(sent.emails.map(({ to }) => to)).toStrictEqual([frank]);
    await expect(query("select email, role from invitations")).resolves.toStrictEqual([
      { email: frank, role: "commenter" },
    ]);

    const unsent = await proposeAs({ allowed: true }, "undeliverable");
    expect(unsent.heard).toMatchObject({ status: "approved", message: sent.heard.message });
  });

  it("any other app can only send the user to the browser", async () => {
    const { emails, prompts, heard } = await proposeAs({ allowed: false }, "accepted");
    expect(heard).toMatchObject({ status: "pending", review_url: expect.any(String) as unknown });
    expect(prompts).toStrictEqual([]);
    expect(emails).toStrictEqual([]);
  });
});

it("each mode needs only its own settings, and hosted refuses single's access rules", () => {
  expect(config.mode).toMatchObject({ kind: "hosted", providers: [{ id: "google" }] });
  expect(() => parseConfig({ ...env, ORG_EMAIL_DOMAINS: "example.com" })).toThrow(
    /only for ORG_MODE=single/,
  );
  expect(() => parseConfig({ ...env, ORG_MODE: "single" })).toThrow(/OIDC_ISSUER/);
});

const inProduction = (provider: object) => () =>
  parseConfig({
    ...env,
    NODE_ENV: "production",
    CONTENT_URL: "https://content.example",
    APP_URL: "https://app.test",
    HOSTED_PROVIDER_CONFIG: JSON.stringify([provider]),
  });

it("production takes no replacement for a provider", () => {
  const inProductionConfig = inProduction(github)();
  expect(inProductionConfig).toHaveProperty("mode.providers.0.webUrl.href", "https://github.com/");
  expect(inProductionConfig).toHaveProperty(
    "mode.providers.0.apiUrl.href",
    "https://api.github.com/",
  );
  expect(inProduction({ ...github, replacementUrl: "https://other.example" })).toThrow(
    /replacementUrl works only outside production/,
  );
  expect(
    inProduction({ ...github, type: "google", replacementUrl: "https://other.example" }),
  ).toThrow(/replacementUrl works only outside production/);
});

it.each([
  { problem: "text that isn't JSON", value: "the-secret" },
  { problem: "a typing error", value: '[{"clientSecret":"the-secret"x' },
  { problem: "no provider", value: "[]" },
  { problem: "one type twice", value: JSON.stringify([github, github]) },
  { problem: "an unknown type", value: JSON.stringify([{ ...github, type: "the-secret" }]) },
  { problem: "an unknown field", value: JSON.stringify([{ ...github, secret: "the-secret" }]) },
  {
    problem: "a wrong field",
    value: JSON.stringify([{ ...github, replacementUrl: "the-secret" }]),
  },
  { problem: "a missing field", value: JSON.stringify([{ ...github, clientId: undefined }]) },
  { problem: "only reviewers", value: JSON.stringify([staticProvider(longReviewLogin)]) },
  {
    problem: "a short reviewer password",
    value: JSON.stringify([github, staticProvider(reviewLogin)]),
  },
  {
    problem: "a reviewer's username twice",
    value: JSON.stringify([github, staticProvider(longReviewLogin, longReviewLogin)]),
  },
])("refuses a provider list with $problem, without printing the secret", ({ value }) => {
  let refusal: unknown;
  try {
    parseConfig({ ...env, HOSTED_PROVIDER_CONFIG: value });
  } catch (error) {
    refusal = error;
  }
  const printed = inspect(refusal, { depth: null });
  expect(printed).toContain("HOSTED_PROVIDER_CONFIG");
  expect(printed).not.toContain("the-secret");
});

it("the front page is public until someone signs in, and links to how agents connect", async () => {
  const appFetch = await startServer(getDb, config);

  const home = await appFetch(appUrl("/"), { redirect: "manual" });
  expect(home.status).toBe(200);
  expect(home.headers.get("cache-control")).toBe("no-store");
  expect(home.headers.get("link")).toContain("</llms.txt>");
  expect(renderedPageSchema.parse(await home.json())).toMatchObject({
    path: "/",
    isHomePage: true,
  });

  const { browse, principal } = await signInToApp(appFetch, erin);
  const { url } = await browse(appUrl("/"));
  expect(url.href).toBe(appUrl(`/org/${principal.orgSlug}`).href);
});
