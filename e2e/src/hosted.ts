import type { Page } from "@playwright/test";

import type { McpTarget } from "./mcp.ts";
import { signInAtIdentityProvider } from "./sign-in.ts";
import { stacks } from "./stack.ts";

const { appUrl, issuerUrl, caddyRootCertificate } = stacks.hosted;

export const signInWithGoogle = async (page: Page, login: string) => {
  await page.getByRole("link", { name: "Continue with Google" }).click();
  await signInAtIdentityProvider(page, login, issuerUrl);
};

export const hostedTarget: McpTarget = {
  mcpUrl: new URL("/mcp", appUrl),
  caCertificate: caddyRootCertificate,
  signIn: signInWithGoogle,
};
