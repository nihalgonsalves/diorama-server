# How MCP Apps display dioramas

The [MCP Apps sandbox](https://modelcontextprotocol.io/extensions/apps/overview#security-model)
protects the chat from the view. `diorama-server` also needs to protect the view from the page. The
view can call tools as the user, so untrusted page scripts must run on a separate origin.

```text
MCP host
└─ Host sandbox
   └─ MCP Apps view (trusted UI and MCP bridge)
      └─ embed.{content domain} (relay)
         └─ {diorama}-{version}.{content domain} (untrusted page)
```

## Why the relay?

Each version has its own origin so relative links work and browser storage stays separate. But the
view must declare which origins it can frame in
[`frameDomains`](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiResourceCsp.html#framedomains)
before it knows which version to show. Some hosts reject wildcards.

The view declares one fixed origin instead. It loads a relay there, and the relay frames the
version. The view's `frame-src` policy applies only to the frame it loads directly.

The relay accepts a `MessageChannel` only from its expected parent. It pins the connection to the
first version origin and forwards messages between the view and the page. The view still validates
page messages.

## Who can frame the page?

Host sandbox origins can vary even between installations. The view reports its own origin and
`location.ancestorOrigins` to `get_diorama_view`. The server checks access to the version and adds
the relay to the front of the list.

The grant records these origins for the page's
[`frame-ancestors` policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors).
The policy checks each ancestor independently. During sign-in, `diorama-server` also checks the
exact order.

## How the frame signs in

1. The view loads `begin` on the version's origin with a fresh nonce.
2. `begin` sets a secret in an HttpOnly cookie. If the browser reports the expected ancestor chain
   in order, `begin` sends the secret's hash and the nonce back through the relay.
3. The view accepts only the first response matching its latest nonce. It passes the hash to
   `bootstrap_diorama_view` for a single-use URL.
4. The frame loads that URL. The content server verifies the secret against the hash, sets a
   partitioned grant cookie and redirects to the page.

The secret ties the URL to the browser that started sign-in. The nonce matters because the page and
`begin` share a frame and origin. A page can ask the view to sign in again when its grant expires,
but that request alone can't make the view accept a hash supplied by the page.

When a page's data requests fail because its grant ended, the page tells the view or the app, which
signs the frame in again and reloads it. If the page has unsaved work, or the view or app can't
confirm its own access, it offers a reload instead. If the app's session has ended, the app offers
sign-in and doesn't sign frames in until the tab reloads, as someone else may have signed in since.
On a diorama's own host, the page shows the notice itself. Renewing the grant in a second, hidden
frame would avoid the reload. But that frame would share the page's origin, so the page could read
the nonce and supply a hash.

The content server checks the grant on each request, so links and assets need no tokens in their
URLs. If the host or browser can't support the exchange, the view offers to open the diorama in a
browser.

## Why the inline list uses small pages

The host's `maxHeight` can exceed the visible space in a chat. In December 2026, Claude Desktop
reported 5,000 px but clipped the view at about 690 px, including its own header. The list uses
short pages without an inner scrollbar. Full screen gives people more room to browse, following the
[Claude](https://claude.com/docs/connectors/building/mcp-apps/design-guidelines) and
[OpenAI](https://developers.openai.com/plugins/concepts/ui-guidelines) guidelines.

Changing pages can resize the frame mid-transition. The list skips view transitions because the
resize can abort them and cause a flash.

## Why the view asks before sending a message

When someone else has contributed code or data to a page, the view shows the contributor and the
proposed message before sending it to the chat. A host's permission prompt can cover the entire
connector. For example, Claude's “Always allow” can apply across dioramas by different authors.
