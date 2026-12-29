import { alice, expect, test } from "../../src/fixtures.ts";
import { publish } from "../../src/mcp.ts";
import { signIn } from "../../src/sign-in.ts";
import { appUrl, homeUrl, versionUrl } from "../../src/stack.ts";

test("pages run their scripts by nonce alone, and load their built stylesheets", async ({
  page,
  mcp,
}) => {
  const title = `<b>Escaped</b> ${crypto.randomUUID()}`;
  await publish(await mcp(alice), "<h1>Page</h1>", title);

  const indexResponse = page.waitForResponse(
    (response) => response.url() === homeUrl && response.status() === 200,
  );
  await page.goto(appUrl.href);
  await signIn(page, alice);
  const policy = (await (await indexResponse).allHeaders())["content-security-policy"] ?? "";
  expect(policy).toMatch(/(^|; )script-src 'nonce-[\w+/=]+' 'strict-dynamic'(;|$)/);
  expect(policy).not.toContain("'unsafe-");

  await expect(page.getByRole("link", { name: title })).toBeVisible();

  const stylesheet = await page.locator('link[rel="stylesheet"]').first().getAttribute("href");
  const response = await page.request.get(new URL(stylesheet ?? "", appUrl).href);
  expect(response.headers()["content-type"]).toContain("text/css");
  expect(response.headers()["cache-control"]).toContain("immutable");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
});

test("a path that would end the shell's script stays text", async ({ page, mcp }) => {
  const diorama = await publish(await mcp(alice), "<h1>Shown</h1>");
  const path = "</script><script>window.injected = true</script>";

  await page.goto(`${diorama.url}?path=${encodeURIComponent(path)}`);
  await signIn(page, alice);

  await expect(page.locator("#page")).toBeAttached();
  expect(await page.evaluate(() => "injected" in window)).toBe(false);
});

test("a signed-out visitor is sent to sign in, and back to where they were", async ({ page }) => {
  const path = "/org/e2e/dioramas/dio_01h455vb4pex5vsknk084sn02q?path=%2Fdocs%2F";
  const response = await page.request.get(new URL(path, appUrl).href, { maxRedirects: 0 });
  expect(response.status()).toBe(303);
  const location = new URL(response.headers()["location"] ?? "", appUrl);
  expect(location.pathname).toBe("/auth/sign-in");
  expect(location.searchParams.get("return_to")).toBe(path);
});

test("unknown paths are not found, signed in or not", async ({ page, mcp }) => {
  const statusOf = async (path: string) =>
    (await page.request.get(new URL(path, appUrl).href, { maxRedirects: 0 })).status();

  const notFound = async (paths: string[]) => {
    expect(await Promise.all(paths.map(statusOf))).toStrictEqual(paths.map(() => 404));
  };

  await notFound(["/no-such-page", "/404", "/assets/missing.js", "/oauth/consent"]);

  const diorama = await publish(await mcp(alice), "<h1>Page</h1>");
  await page.goto(appUrl.href);
  await signIn(page, alice);
  await expect(page.getByRole("button", { name: "Account" })).toBeVisible();

  await notFound([
    "/no-such-page",
    "/org/e2e/dioramas/not-an-id",
    "/org/e2e/dioramas/dio_01h455vb4pex5vsknk084sn02q",
    new URL(diorama.url).pathname.replace("/org/e2e/", "/org/another/"),
    new URL(versionUrl(diorama)).pathname.replace("/org/e2e/", "/org/another/"),
    "/org/another",
    "/org/another/deleted",
  ]);
  await page.goto(new URL("/no-such-page", appUrl).href);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();

  expect(await statusOf(`${homeUrl}?cursor=not-a-cursor`)).toBe(400);
  expect(await statusOf(`${homeUrl}/deleted?cursor=not-a-cursor`)).toBe(400);
  expect(await statusOf(`${diorama.url}?path=${"a".repeat(3000)}`)).toBe(400);
  await page.goto(`${homeUrl}?cursor=not-a-cursor`);
  await expect(page.getByText("Invalid search or page.")).toBeVisible();
});
