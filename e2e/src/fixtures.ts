import type { Client } from "@modelcontextprotocol/client";
import { expect, test as base } from "@playwright/test";

import { connectMcp } from "./mcp.ts";
import { shareDiorama, type SharedWith } from "./sharing.ts";
import { openSignedIn } from "./sign-in.ts";
import { emailFinders, homeUrl } from "./stack.ts";

export const alice = "alice@example.com";

const violationPrefix = "CSP violation:";

export type McpClients = (login: string) => Promise<Client>;

export type ShareDiorama = (dioramaId: string, sharedWith: SharedWith) => Promise<void>;

type WorkerFixtures = {
  mcp: McpClients;
  share: ShareDiorama;
  finder: string;
};

export const test = base.extend<object, WorkerFixtures>({
  /** No page on the app's origin breaks its own policy. Browsers' viewers for text and JSON do. */
  context: async ({ context, baseURL }, provide) => {
    const violations: string[] = [];
    await context.addInitScript(
      ([origin, prefix]) => {
        if (window.location.origin !== origin || document.contentType !== "text/html") return;
        document.addEventListener("securitypolicyviolation", (event) => {
          console.error(`${prefix} ${event.effectiveDirective} ${event.blockedURI}`);
        });
      },
      [new URL(baseURL ?? "").origin, violationPrefix] as const,
    );
    context.on("console", (message) => {
      if (message.text().startsWith(violationPrefix)) violations.push(message.text());
    });
    await provide(context);
    expect(violations).toEqual([]);
  },
  mcp: [
    async ({ browser }, use) => {
      await using connected = new AsyncDisposableStack();
      const clients = new Map<string, Promise<Client>>();
      await use(async (login) => {
        const existing = clients.get(login);
        if (existing) return existing;
        const client = connectMcp(browser, login).then(
          ({ client: created }) => {
            connected.defer(async () => created.close());
            return created;
          },
          (error: unknown) => {
            clients.delete(login);
            throw error;
          },
        );
        clients.set(login, client);
        return client;
      });
    },
    { scope: "worker" },
  ],
  finder: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright needs one
    async ({}, use, { parallelIndex }) => {
      const finder = emailFinders[parallelIndex % emailFinders.length];
      if (finder === undefined) throw new Error("There are no email finders");
      await use(finder);
    },
    { scope: "worker" },
  ],
  share: [
    async ({ browser }, use) => {
      await using context = await browser.newContext({ ignoreHTTPSErrors: true });
      let signedIn: Promise<void> | undefined;
      await use(async (dioramaId, sharedWith) => {
        signedIn ??= context.newPage().then(async (page) => openSignedIn(page, homeUrl, alice));
        await signedIn;
        await shareDiorama(context, dioramaId, sharedWith);
      });
    },
    { scope: "worker" },
  ],
});

export { expect };

export const bob = "bob@example.com";
export const carol = "carol@example.com";
export const dave = "dave@contractor.example";
