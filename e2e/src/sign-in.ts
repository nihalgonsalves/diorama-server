import { expect, type Page } from "@playwright/test";

import { issuerUrl as e2eIssuerUrl } from "./stack.ts";

const password = "password";

export const signInAtIdentityProvider = async (
  page: Page,
  login: string,
  issuerUrl = e2eIssuerUrl,
) => {
  await page.waitForURL((url) => url.href.startsWith(issuerUrl.href));
  await page.locator('input[name="login"]').fill(login);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
};

export const signIn = async (page: Page, login: string, issuerUrl = e2eIssuerUrl) => {
  // The page moves the hash into its links.
  await page.waitForURL(({ hash }) => hash === "");
  await page.getByRole("link", { name: /^Continue with / }).click();
  await signInAtIdentityProvider(page, login, issuerUrl);
};

export const openSignedIn = async (page: Page, url: string, login: string) => {
  await page.goto(url);
  await signIn(page, login);
  await expect(page).toHaveURL(url);
};
