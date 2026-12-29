import type { Subscription } from "@diorama-server/core/changes/change-feed";
import { latest, type Sink } from "@diorama-server/core/changes/latest";
import type { Context } from "hono";
import { type SSEStreamingApi, streamSSE } from "hono/streaming";

import type { IssuedGrant } from "./grant-cookie.ts";
import type { GrantLimiter } from "./grant-limiter.ts";
import { logger } from "./logger.ts";

/** On Workers, only a write shows that the client has left. */
const keepAliveInterval = Temporal.Duration.from({ seconds: 5 });

/** Each value is whole, so a slow client gets only the latest one waiting. */
export const streamLatest = async <T>(
  c: Context,
  openStreams: GrantLimiter,
  grant: IssuedGrant,
  watch: (sink: Sink<T>) => Subscription,
  write: (stream: SSEStreamingApi, value: T) => Promise<boolean>,
  onFailure?: (stream: SSEStreamingApi) => Promise<void>,
) => {
  const slot = await openStreams.acquire(grant);
  if (slot.outcome === "at-capacity") return c.text("Too many open streams", 429);
  return streamSSE(c, async (stream) => {
    const gone = new AbortController();
    stream.onAbort(() => {
      gone.abort();
    });
    const millisecondsLeft = Temporal.Now.instant().until(grant.expiresAt).total("milliseconds");
    // Also frees a stream whose write waits for a client that doesn't read.
    const expiry = setTimeout(
      () => {
        stream.abort();
      },
      Math.max(0, Math.ceil(millisecondsLeft)),
    );
    let keepAlivePending = false;
    const keepAlive = setInterval(() => {
      if (keepAlivePending) return;
      keepAlivePending = true;
      void stream.write(": keep-alive\n\n").finally(() => {
        keepAlivePending = false;
      });
    }, keepAliveInterval.total("milliseconds"));
    try {
      for await (const value of latest(watch, gone.signal)) {
        if (!(await write(stream, value))) return;
      }
    } catch (error) {
      logger.error("A watch failed", { error });
      await onFailure?.(stream);
    } finally {
      clearTimeout(expiry);
      clearInterval(keepAlive);
      await slot[Symbol.asyncDispose]();
    }
  });
};
