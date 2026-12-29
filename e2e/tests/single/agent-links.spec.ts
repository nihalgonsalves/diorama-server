import { browserLinkOutputSchema } from "@diorama-server/server/shared/diorama-tools";

import { alice, expect, test } from "../../src/fixtures.ts";
import { callTool, publish, publishVersion } from "../../src/mcp.ts";
import { appUrl, dioramaOrigin } from "../../src/stack.ts";

test("an agent's browser opens a diorama once through its link, and stays signed in to it", async ({
  browser,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publish(client, '<p id="page">first</p>');
  const link = await callTool(client, browserLinkOutputSchema, "browser_link", {
    diorama_id: diorama.id,
  });

  await using agentContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const agentPage = await agentContext.newPage();
  await agentPage.goto(link.url);
  await expect(agentPage.locator("#page")).toHaveText("first");
  expect(agentPage.url()).toBe(`${dioramaOrigin(diorama.id)}/`);

  await publishVersion(client, diorama, '<p id="page">second</p>');
  await agentPage.reload();
  await expect(agentPage.locator("#page")).toHaveText("second");

  await using otherContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const reused = await otherContext.request.get(link.url, { maxRedirects: 0 });
  expect(reused.status()).toBe(404);
});

test("an agent's link that another site opens needs a click", async ({ browser, mcp }) => {
  const client = await mcp(alice);
  const diorama = await publish(client, '<p id="page">page</p>');
  const link = await callTool(client, browserLinkOutputSchema, "browser_link", {
    diorama_id: diorama.id,
  });

  await using context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(appUrl.href);
  await page.evaluate((url) => {
    window.location.assign(url);
  }, link.url);
  await page.getByRole("button", { name: "Open as the agent of" }).click();
  await expect(page.locator("#page")).toHaveText("page");
  expect(page.url()).toBe(`${dioramaOrigin(diorama.id)}/`);
});
