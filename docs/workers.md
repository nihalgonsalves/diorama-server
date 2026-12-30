# Running diorama-server on Cloudflare Workers

See the [deployment guide](../deploy/cloudflare) for setup and releases. Workers support is
experimental.

The app and content Workers share D1 for metadata and R2 for files. A separate storage Worker runs
one `Diorama` object per diorama for page data and live updates, and one `ChangeRelay` object per
org and person, which stores nothing and only passes on live updates. It has no public route. The
content Worker only reads files, but its bindings allow writes to both R2 and D1.
[Access checks](security.md#what-depends-on-the-deployment) run in application code.

## Operational limits

- Concurrent request and stream limits apply per isolate. Cloudflare’s
  [rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) apply
  per location. MCP clients on Workers share an address for OAuth rate limiting.
- A running query can delay other objects in the same isolate. The object rejects `array-contains`
  searches over four million elements.
- The Workers deployment doesn't support a custom `EMBED_URL` or OpenTelemetry export.

## Recovery

**Restoring D1 alone won't restore a diorama.** Its metadata, page data and files have separate
recovery mechanisms.

- **Metadata.** On Workers Paid,
  [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) can restore the
  database to a point in the past 30 days with `wrangler d1 time-travel restore`.
- **Page data.** Each SQLite-backed object has its own 30-day
  [recovery history](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).
  Restoring it requires code inside the object. diorama-server has no restore operation yet.
- **Files.** R2 lacks [bucket versioning](https://developers.cloudflare.com/r2/api/s3/api/).
  Recovering deleted files requires a separate copy.

These features don't protect against loss of the Cloudflare account.
