import type { GuestRole } from "@diorama-server/core/auth/roles";
import { typeIdSchema, uuidFromTypeId } from "@diorama-server/core/type-ids";
import type { Page } from "@playwright/test";

import type { McpTarget } from "./mcp.ts";
import { reviewLogin } from "./review-login.ts";
import { signInAtIdentityProvider } from "./sign-in.ts";
import { runSql, stacks } from "./stack.ts";

const { appUrl, githubUrl, issuerUrl: e2eIssuerUrl, caddyRootCertificate } = stacks.hosted;

export const signInWithGoogle = async (page: Page, login: string, issuerUrl = e2eIssuerUrl) => {
  await page.getByRole("link", { name: "Continue with Google" }).click();
  await signInAtIdentityProvider(page, login, issuerUrl);
};

export const chooseGitHubAccount = async (page: Page, login: string) =>
  page.context().addCookies([{ name: "login", value: login, url: githubUrl.href }]);

export const signInWithGitHub = async (page: Page, login: string) => {
  await chooseGitHubAccount(page, login);
  await page.getByRole("link", { name: "Continue with GitHub" }).click();
};

export const signInAsReviewer = async (page: Page, password = reviewLogin.password) => {
  await page.getByLabel("Username").fill(reviewLogin.username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
};

export const hostedTarget: McpTarget = {
  mcpUrl: new URL("/mcp", appUrl),
  caCertificate: caddyRootCertificate,
  signIn: signInWithGoogle,
};

export const addGuest = async (dioramaId: string, email: string, role: GuestRole) =>
  runSql(
    `INSERT INTO guest_access (diorama_id, user_id, role)
     SELECT dioramas.id, users.id, :'role' FROM dioramas, users
     WHERE dioramas.id = :'diorama' AND users.email = :'email';`,
    { diorama: uuidFromTypeId(typeIdSchema("dio").parse(dioramaId)), email, role },
    "hosted",
  );
