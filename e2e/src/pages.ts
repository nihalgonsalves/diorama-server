export const teardownPage = ({ hang }: { hang: boolean }) => `<!doctype html>
<p id="ready">…</p>
<script>
  diorama.use("model.message").then((message) => {
    diorama.onteardown = async () => {
      await message?.send("finished");
      ${hang ? "await new Promise(() => {});" : ""}
    };
    document.getElementById("ready").textContent = "ready";
  });
</script>`;

export const pageWithLink = (heading: string) =>
  `<!doctype html><h1>${heading}</h1><a href="./?again">Again</a>`;

export const whereAmIPage = `<!doctype html>
<p id="at"></p>
<a href="./?again">Again</a>
<script>document.getElementById("at").textContent = location.pathname + location.search;</script>`;

/** Colours its text by its colour scheme: rgb(0, 0, 1) when light, rgb(0, 0, 2) when dark. */
export const themedPage = `<!doctype html>
<style>
  :root { color-scheme: light dark; }
  p { color: light-dark(rgb(0, 0, 1), rgb(0, 0, 2)); }
</style>
<p>Themed</p>`;

export const themeSwitchPage = `<!doctype html>
<style>
  :root { color-scheme: light dark; }
  :root.light { color-scheme: light; }
  p { color: light-dark(rgb(0, 0, 1), rgb(0, 0, 2)); }
</style>
<p>Themed</p>
<button type="button">Light</button>
<script>
  document.querySelector("button").addEventListener("click", () => {
    document.documentElement.classList.add("light");
  });
</script>`;

/** Declares both schemes, but styles itself by the system's. */
export const mediaQueryPage = `<!doctype html>
<style>
  :root { color-scheme: light dark; }
  @media (prefers-color-scheme: dark) { p { font-weight: bold; } }
</style>
<p>Themed</p>`;

/** A page that never finishes loading while `never.png` is held back. */
export const neverLoadedPage = `<!doctype html><h1>Still loading</h1><img src="never.png" alt="">`;

/** Sets one variable itself, one in its own layer, and leaves one to the host. */
export const hostStylesPage = `<!doctype html>
<style>
  @layer page {
    :root { --color-text-secondary: rgb(0, 0, 8); }
  }
  :root { --color-text-primary: rgb(0, 0, 9); }
  #own { color: var(--color-text-primary, rgb(0, 0, 0)); }
  #layered { color: var(--color-text-secondary, rgb(0, 0, 0)); }
  #host { color: var(--color-text-danger, rgb(0, 0, 0)); }
</style>
<p id="own">Own</p>
<p id="layered">Layered</p>
<p id="host">Host</p>`;

export const tallPage = (height: number) =>
  `<!doctype html><div style="height: ${height}px">Tall</div>`;

/** Keeps itself while its draft has text, by `beforeunload` in the way `guard` names. */
export const guardedPage = (heading: string, guard: "returnValue" | "returned") => {
  const handler = {
    returnValue: `addEventListener("beforeunload", (event) => { if (unsaved()) event.returnValue = "Unsaved"; });`,
    returned: `onbeforeunload = () => (unsaved() ? "Unsaved" : undefined);`,
  }[guard];
  return `<!doctype html>
<h1>${heading}</h1>
<input id="draft" aria-label="Draft">
<script>
  const unsaved = () => document.getElementById("draft").value !== "";
  ${handler}
</script>`;
};

export const clipboardPage = `<!doctype html>
<button type="button">Copy</button>
<p id="copied"></p>
<script>
  document.querySelector("button").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText("from the page");
      document.getElementById("copied").textContent = "copied";
    } catch (error) {
      document.getElementById("copied").textContent = error.name;
    }
  });
</script>`;

export const refusedRequestsPage = `<!doctype html>
<p id="invalid">…</p>
<p id="unknown">…</p>
<script>
  diorama.use("model.message").then(async (message) => {
    addEventListener("message", (event) => {
      if (event.data?.id === "probe") {
        document.getElementById("unknown").textContent = event.data.error.message;
      }
    });
    parent.postMessage({ jsonrpc: "2.0", id: "probe", method: "tools/call", params: {} }, "*");
    document.getElementById("invalid").textContent = await message
      .send("x".repeat(20_001))
      .then(() => "sent", (error) => error.message);
  });
</script>`;

/** Says which hash it was loaded with, and which it has now. */
export const hashPage = `<!doctype html>
<p>Loaded at <span id="loaded"></span>, now at <span id="now"></span></p>
<a href="#costs">Costs</a>
<a href="#share">Page's own share</a>
<a href="#_diorama/share">App's share</a>
<script>
  const show = (id) => {
    document.getElementById(id).textContent = location.hash || "no hash";
  };
  show("loaded");
  show("now");
  addEventListener("hashchange", () => show("now"));
</script>`;
