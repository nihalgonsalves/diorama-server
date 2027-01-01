import { once } from "node:events";
import { createServer } from "node:http";

import { agentProposalSchema } from "@diorama-server/server/shared/sharing-proposals";
import { accountPath } from "@diorama-server/server/shared/shell";
import { Client } from "@modelcontextprotocol/client";

import { appName } from "../../src/app-name.ts";
import { alice, bob, dave, expect, test } from "../../src/fixtures.ts";
import { beginMcpSignIn, callTool, publish } from "../../src/mcp.ts";
import { openSignedIn, signIn } from "../../src/sign-in.ts";
import { appUrl, homeUrl } from "../../src/stack.ts";
import { expectToIgnoreFastClicks } from "../../src/stolen-clicks.ts";

const page = (title: string) => `<!doctype html><title>${title}</title>`;

const startClient = async () => {
  const server = createServer((request, response) => {
    if (request.url?.startsWith("/moved-callback")) {
      const url = new URL(request.url, `http://${request.headers.host}`);
      url.hostname = "localhost";
      url.pathname = "/callback";
      response.writeHead(308, { location: url.href }).end();
      return;
    }
    response.setHeader("content-type", "text/html");
    response.end(page(request.url?.startsWith("/callback") ? "Callback" : "Client"));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The client isn't on TCP");
  return {
    url: `http://127.0.0.1:${address.port}/`,
    [Symbol.asyncDispose]: async () => server[Symbol.asyncDispose](),
  };
};

test("a sign-in popup keeps its opener until it's back at the client", async ({ page: opener }) => {
  await using client = await startClient();
  const { startAt } = await beginMcpSignIn(`${client.url}callback`);

  await opener.goto(client.url);
  const popupOpened = opener.waitForEvent("popup");
  await opener.evaluate((url) => {
    window.open(url, "sign-in", "popup");
  }, startAt.href);
  const popup = await popupOpened;
  await signIn(popup, alice);
  await popup.getByRole("button", { name: "Allow" }).click();
  await expect(popup).toHaveTitle("Callback");

  expect(await popup.evaluate(() => window.opener !== null)).toBe(true);
});

test("a person who keeps clicking or typing doesn't allow a client by accident, and then does with one click", async ({
  page: browser,
}) => {
  await using client = await startClient();
  await openSignedIn(browser, homeUrl, alice);
  const { startAt } = await beginMcpSignIn(`${client.url}callback`);
  await browser.goto(startAt.href);
  const allow = browser.getByRole("button", { name: "Allow" });

  await expectToIgnoreFastClicks(allow);
  for (let press = 0; press < 8; press += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the key presses follow each other
    await browser.keyboard.press("a", { delay: 200 });
  }
  await expect(allow).toBeDisabled();

  await expect(allow).toBeEnabled();
  await allow.click();
  await expect(browser).toHaveTitle("Callback");
  expect(new URL(browser.url()).searchParams.has("code")).toBe(true);
});

test("an app shares from chat only if the person ticks the box when they connect it", async ({
  page: browser,
}) => {
  await using listener = await startClient();
  await openSignedIn(browser, homeUrl, alice);

  const connectAndPropose = async (allows: boolean) => {
    const { startAt, transport, provider } = await beginMcpSignIn(`${listener.url}callback`);
    await browser.goto(startAt.href);
    const box = browser.getByRole("checkbox", { name: "Manage sharing" });
    await expect(box).not.toBeChecked();
    await expect(browser.getByRole("checkbox", { name: "Send feedback" })).toBeChecked();
    if (allows) await box.check();
    await browser.getByRole("button", { name: "Allow" }).click();
    await expect(browser).toHaveTitle("Callback");
    await transport().finishAuth(new URL(browser.url()).searchParams);

    const client = new Client(
      { name: "e2e", version: "0.0.0" },
      {
        capabilities: { elicitation: { form: {} } },
        versionNegotiation: { mode: { pin: "2026-07-28" } },
      },
    );
    client.setRequestHandler("elicitation/create", () => ({
      action: "accept" as const,
      content: {},
    }));
    await client.connect(transport());
    const diorama = await publish(client, "<h1>Plan</h1>", "Plan");
    const { status } = await callTool(client, agentProposalSchema, "propose_sharing", {
      diorama_id: diorama.id,
      emails: [bob],
    });
    await client.close();
    expect(status).toBe(allows ? "approved" : "pending");

    await browser.goto(new URL(accountPath, appUrl).href);
    const app = browser
      .getByRole("region", { name: "Connected apps" })
      .getByRole("listitem")
      .filter({ hasText: provider.clientMetadata.client_name ?? "" });
    await expect(app).toContainText(allows ? "Can manage sharing" : "Can’t manage sharing");
    await expect(app).toContainText("Can send feedback");
  };

  await connectAndPropose(false);
  await connectAndPropose(true);
});

test("both answers reach a client whose callback redirects to another origin", async ({
  page: browser,
}) => {
  await using client = await startClient();
  await openSignedIn(browser, homeUrl, alice);
  const { startAt } = await beginMcpSignIn(`${client.url}moved-callback`);

  const answer = async (name: "Allow" | "Deny") => {
    await browser.goto(startAt.href);
    await browser.getByRole("button", { name }).click();
    await expect(browser).toHaveTitle("Callback");
    return new URL(browser.url());
  };

  const denied = await answer("Deny");
  expect(denied.hostname).toBe("localhost");
  expect(denied.searchParams.get("error")).toBe("access_denied");
  const allowed = await answer("Allow");
  expect(allowed.hostname).toBe("localhost");
  expect(allowed.searchParams.has("code")).toBe(true);
});

test("a person who signs in to connect a client is signed in to the app, also after using another account", async ({
  page: browser,
}) => {
  await using client = await startClient();
  const { startAt } = await beginMcpSignIn(`${client.url}callback`);
  await browser.goto(startAt.href);
  await signIn(browser, alice);

  await expect(browser.getByRole("main")).toContainText(`also signed in to ${appName}`);
  await browser.getByRole("link", { name: "Change account" }).click();
  await signIn(browser, bob);
  await expect(browser.getByRole("main")).toContainText(`Acts as${bob}`);
  await expect(browser.getByRole("main")).toContainText(`stays signed in as ${alice}`);
  await browser.getByRole("button", { name: "Allow" }).click();
  await expect(browser).toHaveTitle("Callback");

  const app = await browser.context().newPage();
  await app.goto(homeUrl);
  await expect(app).toHaveURL(homeUrl);
  await app.getByRole("button", { name: "Account" }).click();
  await expect(app.getByText(alice)).toBeVisible();
});

test("an account outside the org's group can't sign in", async ({ page: browser }) => {
  await browser.goto(appUrl.href);
  await signIn(browser, dave);
  await expect(browser.getByText("This account can't sign in to Diorama E2E.")).toBeVisible();
});
