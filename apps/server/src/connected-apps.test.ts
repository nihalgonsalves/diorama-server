import type { Principal } from "@diorama-server/core/auth/principal";
import { createPostgresOAuthStore } from "@diorama-server/storage-postgres/oauth-store";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  config,
  connect,
  createTestOAuthClient,
  metadataDocumentClientId,
  postMcp,
  requestRefresh,
  signInToApp,
  signInToMcp,
  startServer,
} from "../test/testing.ts";

import { createClientNames } from "./oauth/client-names.ts";
import { createConnectedAppsData } from "./routes/account-page.ts";

const getDb = useTestDatabase();
const appUrl = (path: string) => new URL(path, config.publicUrl);

const alice = "alice@example.com";
const bob = "bob@example.com";

let appFetch: typeof fetch;

beforeAll(async () => {
  appFetch = await startServer(getDb);
});

beforeEach(async () => {
  await getDb().$client.query("delete from grants");
});

const connectApp = async (
  login: string,
  clientMetadataUrl?: string,
  consentFields?: Record<string, string>,
  serverFetch = appFetch,
) => {
  const oauthClient = createTestOAuthClient(clientMetadataUrl);
  await signInToMcp(serverFetch, oauthClient, login, undefined, consentFields);
  return {
    oauthClient,
    clientId: oauthClient.clientId() ?? "",
    accessToken: oauthClient.accessToken() ?? "",
    refreshToken: oauthClient.refreshToken() ?? "",
  };
};

const withFeedback = async () => startServer(getDb, { ...config, feedbackEnabled: true });

type App = Awaited<ReturnType<typeof connectApp>>;

const isConnected = async ({ accessToken }: Pick<App, "accessToken">) => {
  const response = await postMcp(
    appFetch,
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
    accessToken,
  );
  return response.status === 200;
};

const connectedOf = async (apps: App[]) => Promise.all(apps.map(isConnected));

const listConnected = async (principal: Principal) =>
  createConnectedAppsData({
    store: createPostgresOAuthStore(getDb()),
    clientNames: createClientNames(config.serverSecrets),
  })(principal);

const signInBrowser = async (serverFetch = appFetch) => {
  const { browse, principal } = await signInToApp(serverFetch, alice);
  const send = async (method: "POST" | "PATCH", path: string, body: object) =>
    (
      await browse(appUrl(path), {
        method,
        headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    ).response.status;
  return {
    principal,
    changePermissions: async ({ clientId }: App, permissions: object) =>
      send("PATCH", "/api/connected-apps/permissions", { client_id: clientId, ...permissions }),
    disconnect: async ({ clientId }: App) =>
      send("POST", "/api/connected-apps/disconnect", { client_id: clientId }),
    disconnectAll: async () => send("POST", "/api/connected-apps/disconnect-all", {}),
  };
};

describe("a person who disconnects apps in their browser", () => {
  it("ends every grant of that app, and no other app's or person's", async () => {
    const first = await connectApp(alice, metadataDocumentClientId);
    const second = await connectApp(alice, metadataDocumentClientId);
    const other = await connectApp(alice);
    const ofBob = await connectApp(bob, metadataDocumentClientId);
    const apps = [first, second, other, ofBob];
    await expect(connectedOf(apps)).resolves.toStrictEqual([true, true, true, true]);
    const { principal, disconnect, disconnectAll } = await signInBrowser();
    await expect(listConnected(principal)).resolves.toMatchObject([
      { name: { type: "self-chosen", name: "integration test" }, connections: 1 },
      { name: { type: "verified-host", name: "client.example" }, connections: 2 },
    ]);

    await expect(disconnect(first)).resolves.toBe(204);
    await expect(connectedOf(apps)).resolves.toStrictEqual([false, false, true, true]);
    await expect(listConnected(principal)).resolves.toMatchObject([{ client_id: other.clientId }]);

    await expect(disconnectAll()).resolves.toBe(204);
    await expect(connectedOf(apps)).resolves.toStrictEqual([false, false, false, true]);
  });

  it("can't have an agent do it for them", async () => {
    const app = await connectApp(alice);

    const response = await appFetch(appUrl("/api/connected-apps/disconnect-all"), {
      method: "POST",
      headers: {
        authorization: `Bearer ${app.accessToken}`,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(response.status).toBe(401);

    const client = await connect(app.oauthClient, appFetch);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.filter(({ name }) => /connect/i.test(name))).toStrictEqual([]);
    await expect(isConnected(app)).resolves.toBe(true);
  });
});

describe("a person who changes an app's permissions in their browser", () => {
  it("is asked about feedback only where the server offers it", async () => {
    const offering = await withFeedback();
    await connectApp(alice);
    await connectApp(alice, undefined, {}, offering);
    await connectApp(alice, undefined, { sends_feedback: "on" }, offering);

    const { rows } = await getDb().$client.query(
      "select sends_feedback from grants order by created_at",
    );
    expect(rows).toStrictEqual([
      { sends_feedback: true },
      { sends_feedback: false },
      { sends_feedback: true },
    ]);
  });

  it("changes only the permissions they give", async () => {
    const app = await connectApp(alice);
    const { principal, changePermissions } = await signInBrowser();

    await expect(changePermissions(app, { shares_from_chat: true })).resolves.toBe(204);
    await expect(listConnected(principal)).resolves.toMatchObject([
      { shares_from_chat: true, sends_feedback: true },
    ]);

    await expect(changePermissions(app, {})).resolves.toBe(400);
    await expect(changePermissions(app, { sends_feedback: false })).resolves.toBe(404);
    const offering = await signInBrowser(await withFeedback());
    await expect(offering.changePermissions(app, { sends_feedback: false })).resolves.toBe(204);
    await expect(listConnected(principal)).resolves.toMatchObject([
      { shares_from_chat: true, sends_feedback: false },
    ]);
  });

  it("can't have an agent do it for them", async () => {
    const app = await connectApp(alice);
    const response = await appFetch(appUrl("/api/connected-apps/permissions"), {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${app.accessToken}`,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      },
      body: JSON.stringify({ client_id: app.clientId, shares_from_chat: true }),
    });
    expect(response.status).toBe(401);

    const client = await connect(app.oauthClient, appFetch);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.filter(({ name }) => /permission/i.test(name))).toStrictEqual([]);
  });
});

const revocationEndpoint = async () => {
  const metadata = await appFetch(appUrl("/.well-known/oauth-authorization-server"));
  return z.object({ revocation_endpoint: z.url() }).parse(await metadata.json())
    .revocation_endpoint;
};

const requestRevocation = async (body: Record<string, string>) =>
  appFetch(await revocationEndpoint(), { method: "POST", body: new URLSearchParams(body) });

describe("an app that revokes a token", () => {
  const tokensSchema = z.object({ access_token: z.string(), refresh_token: z.string() });

  const refreshed = async ({ clientId, refreshToken }: App) => {
    const response = await requestRefresh(appFetch, clientId, refreshToken);
    return tokensSchema.parse(await response.json());
  };

  it.each(["access", "refresh", "replaced refresh", "twice replaced refresh"])(
    "ends its whole grant with the %s token",
    async (kind) => {
      const app = await connectApp(alice);
      const other = await connectApp(alice);
      const next = await refreshed(app);
      const current = await refreshed({ ...app, refreshToken: next.refresh_token });
      const token = {
        access: current.access_token,
        refresh: current.refresh_token,
        "replaced refresh": next.refresh_token,
        "twice replaced refresh": app.refreshToken,
      }[kind];

      const response = await requestRevocation({ client_id: app.clientId, token: token ?? "" });

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(isConnected(app)).resolves.toBe(false);
      await expect(isConnected({ accessToken: current.access_token })).resolves.toBe(false);
      const refresh = await requestRefresh(appFetch, app.clientId, current.refresh_token);
      expect(refresh.status).toBe(400);
      await expect(isConnected(other)).resolves.toBe(true);
    },
  );

  it("changes nothing with a token that is unknown, expired or another app's", async () => {
    const app = await connectApp(alice);
    const other = await connectApp(alice, metadataDocumentClientId);

    for (const [clientId, token] of [
      [app.clientId, "unknown"],
      [other.clientId, app.accessToken],
      [other.clientId, app.refreshToken],
    ] as const) {
      const response = await requestRevocation({ client_id: clientId, token });
      expect(response.status).toBe(200);
    }
    await expect(connectedOf([app, other])).resolves.toStrictEqual([true, true]);

    await getDb().$client.query("update access_tokens set expires_at = now()");
    await requestRevocation({ client_id: app.clientId, token: app.accessToken });
    expect((await requestRefresh(appFetch, app.clientId, app.refreshToken)).status).toBe(200);
  });

  it("is told what its request lacks", async () => {
    const response = await requestRevocation({ client_id: "client" });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_request" });
  });
});
