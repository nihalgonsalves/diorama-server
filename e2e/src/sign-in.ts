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

export const openSignedIn = async (page: Page, url: string, login: string) => {
  await page.goto(url);
  await signInAtIdentityProvider(page, login);
  await expect(page).toHaveURL(url);
};
