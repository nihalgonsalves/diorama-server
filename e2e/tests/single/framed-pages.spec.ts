import { alice, expect, test } from "../../src/fixtures.ts";
import { showInHost } from "../../src/host.ts";
import { publish, publishFiles, publishVersion } from "../../src/mcp.ts";
import { chooseFromMenu } from "../../src/menus.ts";
import { guardedPage } from "../../src/pages.ts";
import { openSignedIn } from "../../src/sign-in.ts";
import { dioramaOrigin } from "../../src/stack.ts";

const framingPage = `<!doctype html>
<title>Framing</title>
<h1>Outer</h1>
<iframe src="parts/child.html" title="Child"></iframe>`;

const framedPage = `<!doctype html>
<style>
  :root { color-scheme: light dark; }
  p { color: light-dark(rgb(0, 0, 1), rgb(0, 0, 2)); }
</style>
<p id="data">…</p>
<button type="button">Open</button>
<script type="module">
  const db = await diorama.use("data");
  const note = db.doc("notes/framed");
  await note.set({ text: "written in the frame" }, { ifVersion: null });
  document.getElementById("data").textContent = (await note.get()).data.text;
  const link = await diorama.use("link");
  document.querySelector("button").addEventListener("click", () => link.open("./other.html"));
</script>`;

test("a page frames another of its diorama's, which gets its data, capabilities and theme", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publishFiles(client, {
    "index.html": framingPage,
    "parts/child.html": framedPage,
  });
  const { diorama: outer, events } = await showInHost(page, client, {
    toolName: "open_diorama",
    args: { diorama_id: diorama.id },
    capabilities: { openLinks: {} },
    hostContext: { theme: "dark" },
  });

  await expect(outer.getByRole("heading", { name: "Outer" })).toBeVisible();
  const child = outer.frameLocator("iframe");
  await expect(child.getByText("written in the frame")).toBeVisible();
  await expect
    .poll(async () => child.locator("html").evaluate((element) => element.style.colorScheme))
    .toBe("dark");
  await child.getByRole("button", { name: "Open" }).click();
  await expect
    .poll(() => events.filter(({ type }) => type === "open-link"))
    .toEqual([
      {
        type: "open-link",
        params: { url: expect.stringMatching(/^https:\/\/[^/]+\/parts\/other\.html$/) },
      },
    ]);
});

test("the menu opens the diorama's own host, which shows a framed page too", async ({
  page,
  mcp,
}) => {
  const diorama = await publishFiles(await mcp(alice), {
    "index.html": framingPage,
    "parts/child.html": "<!doctype html><p>Framed</p>",
  });
  await openSignedIn(page, diorama.url, alice);
  const opening = page.waitForEvent("popup");
  await chooseFromMenu(page, "Framing", "Open on its own");
  const own = await opening;
  await expect(own.frameLocator("iframe").getByText("Framed")).toBeVisible();
  expect(new URL(own.url()).origin).toBe(dioramaOrigin(diorama.id));
});

test("unsaved input in a framed page keeps the page from moving to a new version", async ({
  page,
  mcp,
}) => {
  const client = await mcp(alice);
  const diorama = await publishFiles(client, {
    "index.html": framingPage,
    "parts/child.html": guardedPage("Guarded", "returnValue"),
  });
  await openSignedIn(page, diorama.url, alice);
  const outer = page.frameLocator("#page");
  const draft = outer.frameLocator("iframe").getByLabel("Draft");
  await draft.fill("unsaved");

  await publishVersion(client, diorama, "<!doctype html><h1>Newer</h1>");

  await expect(page.getByText(/Version \d+ is available\./)).toBeVisible();
  await expect(draft).toHaveValue("unsaved");
});

test("a page can't run scripts in its origin's error pages, or in a proxy's", async ({
  page,
  mcp,
}) => {
  const diorama = await publish(await mcp(alice), framingPage);
  const fromProxy = await page.request.get(`${dioramaOrigin(diorama.id)}/from-proxy`);
  expect(fromProxy.status()).toBe(400);
  expect(fromProxy.headers()).not.toHaveProperty("content-security-policy");
  await openSignedIn(page, diorama.url, alice);
  const outer = page.frameLocator("#page");
  await expect(outer.getByRole("heading", { name: "Outer" })).toBeVisible();
  const frames = await Promise.all(
    [
      { src: "/missing", credentialless: false },
      { src: "/from-proxy", credentialless: false },
      { src: "/from-proxy", credentialless: true },
    ].map(async (attributes) =>
      outer.locator("body").evaluateHandle((body, { src, credentialless }) => {
        const frame = document.createElement("iframe");
        frame.toggleAttribute("credentialless", credentialless);
        frame.src = src;
        body.append(frame);
        return frame;
      }, attributes),
    ),
  );
  await expect
    .poll(async () =>
      Promise.all(
        frames.map(async (frame) => frame.evaluate((element) => element.contentDocument === null)),
      ),
    )
    .toEqual([true, true, true]);
});
