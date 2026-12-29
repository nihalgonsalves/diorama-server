# Production example with Docker Compose

This example runs the whole server on one machine:

- [Traefik](https://traefik.io) ends TLS and gets the certificates from Let's Encrypt.
- SQLite stores the data, and SeaweedFS stores the files.
- Smokescreen blocks requests to private addresses.

You need an OIDC provider and two domains. The [environment reference](../../docs/environment.md)
describes the server settings.

1. Point the app's host, such as `dioramas.example.com`, and `*.{content domain}` at the machine.
   Open ports 80 and 443.
2. Copy the two example files, and fill them in:

   ```sh
   cp .env.example .env
   cp dns.env.example dns.env
   ```

3. Start it. This also builds the image:

   ```sh
   COMMIT_SHA=$(git rev-parse HEAD) docker compose up --detach --build --wait
   ```

To update, get the new source and run the same command again.

- `dns.env` is only for Traefik. It needs access to the DNS of the content domain, because wildcard
  certificates use the DNS challenge. The example is for Cloudflare. The page of your provider in
  [lego's list](https://go-acme.github.io/lego/dns/) names its variables.
- The app's certificate uses the TLS challenge, so Let's Encrypt must reach Traefik on port 443
  directly. If another proxy ends TLS in front of Traefik, use the DNS challenge for the app too.
  Then also change `TRUSTED_PROXY_HOPS`, and set Traefik's `forwardedHeaders.trustedIPs` to the
  addresses of that proxy.
- If you publish `AAAA` records, set `enable_ipv6: true` on the default network. Without it, Docker
  can hide the addresses of IPv6 clients, and they then share one rate limit.
- Back up the volumes `data` and `files`. For the SQLite file in `data`, see
  [storage](../../docs/deployment.md#storage).
