import { emailTextTo } from "../../src/emails.ts";
import { expect, test } from "../../src/fixtures.ts";
import { chooseGitHubAccount, hostedTarget, signInWithGitHub } from "../../src/hosted.ts";
import { connectMcp, publish } from "../../src/mcp.ts";
import { stacks } from "../../src/stack.ts";

test("a person deletes their account, and signs in to a new one without their dioramas", async ({
  page,
  browser,
}) => {
  const person = `person-${crypto.randomUUID()}`;
  const { client } = await connectMcp(browser, person, {
    target: { ...hostedTarget, signIn: signInWithGitHub },
  });
  const title = `Deletion ${crypto.randomUUID()}`;
  const { url } = await publish(client, "<!doctype html><h1>Mine</h1>", title);
  await client.close();

  await page.goto(new URL("/account", stacks.hosted.appUrl).href);
  await signInWithGitHub(page, person);
  const section = page.getByRole("region", { name: "Delete account" });
  const dialog = page.getByRole("alertdialog", { name: "Delete your account?" });
  const confirmAs = async (login: string) => {
    await chooseGitHubAccount(page, login);
    await section.getByRole("button", { name: "Delete account" }).click();
    const proceed = dialog.getByRole("button", { name: "Continue" });
    await expect(proceed).toBeDisabled();
    await dialog.getByRole("textbox").fill("delete my account");
    await proceed.click();
  };

  await confirmAs(`other-${person}`);
  await expect(section.getByRole("alert")).toContainText("different account");

  await confirmAs(person);
  await expect(page.getByText("Your account is deleted")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Your account is deleted")).toBeVisible();
  expect(await emailTextTo(`${person}@example.com`)).toContain("has been deleted");

  await page.goto(url);
  await signInWithGitHub(page, person);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  await page.goto(new URL("/account", stacks.hosted.appUrl).href);
  await expect(section).toBeVisible();
});
