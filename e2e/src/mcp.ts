import { readFile } from "node:fs/promises";
import { rootCertificates } from "node:tls";

import {
  dioramaWithFilesSchema,
  publishedSchema,
} from "@diorama-server/server/shared/diorama-tools";
import {
  Client,
  type OAuthClientInformationMixed,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type OAuthTokens,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { EXTENSION_ID, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { Browser, Page } from "@playwright/test";
import { Agent, setGlobalDispatcher } from "undici";
import type { z } from "zod";

import { signIn } from "./sign-in.ts";
import { appUrl, caddyRootCertificate } from "./stack.ts";

export type McpTarget = {
  mcpUrl: URL;
  caCertificate: URL;
  signIn: (page: Page, login: string) => Promise<void>;
};

export const e2eTarget: McpTarget = {
  mcpUrl: new URL("/mcp", appUrl),
  caCertificate: caddyRootCertificate,
  signIn,
};

const defaultRedirectUrl = "http://127.0.0.1:43210/callback";

const createProvider = (redirectUrl: string) => {
  let clientInformation: OAuthClientInformationMixed | undefined;
  let tokens: OAuthTokens | undefined;
  let codeVerifier: string | undefined;
  let discoveryState: OAuthDiscoveryState | undefined;
  let authorizationUrl: URL | undefined;

  const provider: OAuthClientProvider = {
    redirectUrl,
    clientMetadata: {
      // Client ids encode the registration, to the second: tests revoke grants by client id.
      client_name: `e2e ${crypto.randomUUID()}`,
      redirect_uris: [redirectUrl],
      token_endpoint_auth_method: "none",
    },
    clientInformation: () => clientInformation,
    saveClientInformation: (info) => {
      clientInformation = info;
    },
    tokens: () => tokens,
    saveTokens: (saved) => {
      tokens = saved;
    },
    redirectToAuthorization: (url) => {
      authorizationUrl = url;
    },
    saveCodeVerifier: (verifier) => {
      codeVerifier = verifier;
    },
    codeVerifier: () => {
      if (codeVerifier === undefined) throw new Error("No code verifier saved");
      return codeVerifier;
    },
    saveDiscoveryState: (state) => {
      discoveryState = state;
    },
    discoveryState: () => discoveryState,
  };
  return { provider, authorizationUrl: () => authorizationUrl };
};

export const trustCertificateAuthority = async (caCertificate: URL | string) => {
  setGlobalDispatcher(
    new Agent({ connect: { ca: [...rootCertificates, await readFile(caCertificate, "utf8")] } }),
  );
};

export const beginMcpSignIn = async (
  redirectUrl = defaultRedirectUrl,
  { mcpUrl, caCertificate }: McpTarget = e2eTarget,
) => {
  await trustCertificateAuthority(caCertificate);
  const { provider, authorizationUrl } = createProvider(redirectUrl);
  const transport = () => new StreamableHTTPClientTransport(mcpUrl, { authProvider: provider });

  try {
    await new Client({ name: "e2e", version: "0.0.0" }).connect(transport());
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) throw error;
  }
  const startAt = authorizationUrl();
  if (!startAt) throw new Error("The client was not sent to sign in");
  return { startAt, transport, provider };
};

/** What Claude and ChatGPT declare. */
const mcpAppsCapabilities = {
  extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } },
};

export const connectMcp = async (
  browser: Browser,
  login: string,
  {
    mcpApps = true,
    era = "modern",
    target = e2eTarget,
    allowsSharing = false,
    formAnswer,
  }: {
    mcpApps?: boolean;
    era?: "legacy" | "modern";
    target?: McpTarget;
    allowsSharing?: boolean;
    formAnswer?: Record<string, string>;
  } = {},
) => {
  const { startAt, transport, provider } = await beginMcpSignIn(defaultRedirectUrl, target);

  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const page = await context.newPage();
    await page.goto(startAt.href);
    await target.signIn(page, login);
    if (allowsSharing) await page.getByRole("checkbox", { name: "Manage sharing" }).check();
    // Nothing listens on the redirect URL: the request only has to be seen, not answered.
    const callback = page.waitForRequest((request) => request.url().startsWith(defaultRedirectUrl));
    await page.getByRole("button", { name: "Allow" }).click();
    await transport().finishAuth(new URL((await callback).url()).searchParams);
  } finally {
    await context.close();
  }

  const client = new Client(
    { name: "e2e", version: "0.0.0" },
    {
      capabilities: {
        ...(mcpApps && mcpAppsCapabilities),
        ...(formAnswer && { elicitation: { form: {} } }),
      },
      // As Claude and ChatGPT do: only this era declares capabilities with each request.
      versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" },
    },
  );
  if (formAnswer) {
    client.setRequestHandler("elicitation/create", () => ({
      action: "accept",
      content: formAnswer,
    }));
  }
  await client.connect(transport());
  const clientId = (await provider.clientInformation())?.client_id;
  if (clientId === undefined) throw new Error("The client wasn't registered");
  return { client, clientId, provider };
};

export const callTool = async <T extends z.ZodType>(
  client: Client,
  schema: T,
  name: string,
  args: Record<string, unknown>,
): Promise<z.infer<T>> => {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError === true) throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
  return schema.parse(result.structuredContent);
};

export const publishVersion = async (
  client: Client,
  diorama: { id: string; current_version: { id: string } },
  content: string,
  resolves: string[] = [],
) =>
  callTool(client, publishedSchema, "edit_diorama", {
    diorama_id: diorama.id,
    base_version_id: diorama.current_version.id,
    files: [{ path: "index.html", content }],
    resolves,
  });

const leadingDoctype = /^\s*<!doctype[^>]*>/i;

export const publish = async (client: Client, content: string, title?: string) => {
  const doctype = leadingDoctype.exec(content)?.[0] ?? "";
  const page =
    title === undefined
      ? content
      : `${doctype}<title>${title}</title>${content.slice(doctype.length)}`;
  return (await callTool(client, dioramaWithFilesSchema, "create_diorama", { content: page }))
    .diorama;
};

export const publishFiles = async (
  client: Client,
  { "index.html": content, ...others }: { "index.html": string; [path: string]: string },
) => {
  const created = await publish(client, content);
  const { diorama } = await callTool(client, publishedSchema, "edit_diorama", {
    diorama_id: created.id,
    base_version_id: created.current_version.id,
    files: Object.entries(others).map(([path, file]) => ({ path, content: file })),
  });
  return diorama;
};
